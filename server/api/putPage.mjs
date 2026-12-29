import partCatalog from "../../dist/kroy/parts.json" with { type: "json" };
import { apiLog } from '../apiDiagnostics.mjs';
import { setRequestLogContext } from '../logger.mjs';
import widgetCatalog from "../../dist/kroy/widgets.json" with { type: "json" };
import { pool } from "../../db/client.mjs";
import getHostname from "./getHostname.mjs";
import isUuid from "./isUuid.mjs";
import { isPlainObject } from "../../shared/pageContent.mjs";
import { validateDocumentContent, validateSystemPageContent } from "../../shared/pageTemplates.mjs";
import { putPageLayout } from "./pageTemplates.mjs";
import { repairDocumentBlocks } from '../../shared/lexicalEditor.mjs';

export default async function putPage(c) {
  const pageId = c.req.param("pageId");

  if (!isUuid(pageId)) {
    return c.json({ error: "Invalid UUID", details: [{ path: "pageId", code: "invalid_format", message: "Некорректный идентификатор страницы." }] }, 400);
  }

  let body;

  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid request", details: [{ path: "body", code: "invalid_json", message: "Тело запроса должно содержать корректный JSON." }] }, 400);
  }

  if (isPlainObject(body)) {
    if (Object.hasOwn(body, 'content')) body = { ...body, content: repairDocumentBlocks(body.content) };
    const fields = ['content', 'templateSelection', 'templateChanges', 'footerChanges', 'expectedSelection', 'expectedDefaultTemplateId', 'expectedLegalVersion', 'isLegalDocument'];
    const unknown = Object.keys(body).filter((key) => !fields.includes(key));
    if (unknown.length) {
      return c.json({ error: 'Неизвестные поля запроса', code: 'unknown_fields',
        details: unknown.map((key) => ({ path: key, code: 'unknown_field', message: 'Поле не поддерживается обработчиком сохранения страницы.' })) }, 400);
    }
    if (Object.keys(body).some((key) => key !== 'content')
        || (Array.isArray(body.content) && body.content.some((block) => block?.part === '@kroy/header'))) {
      return putPageLayout(c, pageId, body);
    }
  }

  const details = isPlainObject(body)
    ? validateDocumentContent(body.content, partCatalog, widgetCatalog, { deferSystemPartCheck: true })
    : [{ path: "content", code: "invalid_format", message: "Тело запроса должно быть объектом." }];
  if (details.length) {
    return c.json({ error: "Invalid content", details }, 400);
  }

  const hostname = getHostname(c);
  if (!hostname) return c.json({ error: "Page not found", details: [] }, 404);

  const sectionIds = [];
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const { rows: [page] } = await client.query(
      `SELECT p.site_id, p.page_type, p.data_source, p.is_legal_document, p.system_key
       FROM pages p
       JOIN domains d ON d.site_id = p.site_id
       WHERE p.id = $1 AND p.deleted_at IS NULL AND d.hostname = $2
       FOR UPDATE OF p`,
      [pageId, hostname],
    );
    if (!page) {
      await client.query('ROLLBACK');
      return c.json({ error: 'Page not found', details: [] }, 404);
    }
    setRequestLogContext({ siteId: page.site_id });
    if (page.is_legal_document) {
      await client.query('ROLLBACK');
      return c.json({ error: 'Загрузите актуальную версию документа.', code: 'legal_document_conflict' }, 409);
    }
    const contentErrors = validateSystemPageContent(body.content, page.system_key);
    if (contentErrors.length) {
      await client.query('ROLLBACK');
      return c.json({ error: 'Invalid content', details: contentErrors }, 400);
    }

    for (const [index, block] of body.content.entries()) {
      if (block.part !== '@kroy/material-list') continue;
      const sectionId = block.props.sectionId;
      if (sectionId === '' || sectionId === null || sectionId === undefined) {
        if (page.page_type === 'list' && page.data_source === 'materials') continue;
        await client.query('ROLLBACK');
        return c.json({ error: 'Select a material section for this block', details: [{ path: `content[${index}].props.sectionId`, code: 'required', message: 'Выберите раздел материалов.' }] }, 400);
      }
      if (!isUuid(sectionId)) {
        await client.query('ROLLBACK');
        return c.json({ error: 'Invalid material section', details: [{ path: 'content', code: 'invalid_section', message: 'Раздел материалов отсутствует или недоступен на этом сайте.' }] }, 400);
      }
      sectionIds.push(sectionId);
    }

    const uniqueSectionIds = [...new Set(sectionIds)];
    if (uniqueSectionIds.length) {
      const { rows } = await client.query(
        `SELECT id FROM material_sections
         WHERE site_id = $1 AND id = ANY($2::uuid[])
         FOR KEY SHARE`,
        [page.site_id, uniqueSectionIds],
      );
      if (rows.length !== uniqueSectionIds.length) {
        await client.query('ROLLBACK');
        return c.json({ error: 'Invalid material section', details: [{ path: 'content', code: 'invalid_section', message: 'Раздел материалов отсутствует или недоступен на этом сайте.' }] }, 400);
      }
    }

    const { rows } = await client.query(
      `UPDATE pages p
       SET content = $1
       FROM domains d
       WHERE p.id = $2
         AND p.site_id = $4
         AND p.site_id = d.site_id
         AND p.deleted_at IS NULL
         AND d.hostname = $3
        RETURNING p.id, p.site_id, p.path, p.title, p.content, p.seo, p.appearance`,
      [JSON.stringify(body.content), pageId, hostname, page.site_id],
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return c.json({ error: 'Page not found', details: [] }, 404);
    }

    await client.query('COMMIT');
    return rows[0];
  } catch (error) {
    await client?.query('ROLLBACK').catch(() => {});
    apiLog.error({ err: error, pageId }, 'Page update failed');
    return c.json({ error: 'Internal server error', details: [] }, 500);
  } finally {
    client?.release();
  }
}
