import { useEffect, useRef, useState } from 'react';
import { DOCUMENT_TYPES, MAX_DOCUMENT_SIZE } from '../../shared/documentMedia.mjs';
import Button from '../ui/Button.jsx';
import { Input } from '../ui/NativeControls.jsx';
import styles from './Field.module.css';

const accept = Object.keys(DOCUMENT_TYPES).map((extension) => `.${extension}`).join(',');

export default function DocumentFileField({ label, value, onChange }) {
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState('');
    const request = useRef(null);
    useEffect(() => () => request.current?.abort(), []);

    async function upload(event) {
        const input = event.currentTarget;
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        if (!file.size || file.size > MAX_DOCUMENT_SIZE) {
            setError('Выберите непустой файл размером до 10 МБ');
            return;
        }

        const controller = new AbortController();
        request.current = controller;
        setError('');
        setUploading(true);
        try {
            const body = new FormData();
            body.set('file', file);
            const response = await fetch('/api/media', {
                method: 'POST', headers: { 'X-Media-Kind': 'document' }, body, signal: controller.signal,
            });
            const result = await response.json().catch(() => null);
            if (!response.ok || !result) throw new Error(result?.error || 'Не удалось загрузить файл');
            if (!controller.signal.aborted) onChange({ id: result.id, name: result.name });
        } catch (error) {
            if (!controller.signal.aborted) setError(error.message);
        } finally {
            if (!controller.signal.aborted) setUploading(false);
        }
    }

    return <div className={styles.field}>
        <label className={styles.field}>
            {label}
            <Input type="file" accept={accept} disabled={uploading} onChange={upload} />
        </label>
        {value?.name && <small className={styles.fileName}>{value.name}</small>}
        {value?.id && <div>
            <Button type="button" variant="compact" disabled={uploading} onClick={() => { setError(''); onChange(''); }}>
                Убрать файл
            </Button>
        </div>}
        {uploading && <small role="status">Загрузка файла…</small>}
        {error && <small role="alert">{error}</small>}
    </div>;
}
