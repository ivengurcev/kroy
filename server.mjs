import { withApiDiagnostics } from './server/apiDiagnostics.mjs';
import { configureHttpLogging } from './server/httpLogging.mjs';
import { configureHealth } from './server/health.mjs';
import { logger } from './server/logger.mjs';
import createApp from '@vyaz/core/createApp.mjs';
import { verifyAuthRedirect } from '@vyaz/core/server/auth.mjs';
import auth, { hasAccess } from './server/auth.mjs';
import deletePage from './server/api/deletePage.mjs';
import getMedia from './server/api/getMedia.mjs';
import getPage from './server/api/getPage.mjs';
import getSitePreview from './server/api/getSitePreview.mjs';
import { getSitePublishStatus, startSitePublish } from './server/api/sitePublish.mjs';
import patchPage from './server/api/patchPage.mjs';
import postPage from './server/api/postPage.mjs';
import postDetailTemplate from './server/api/postDetailTemplate.mjs';
import postMedia from './server/api/postMedia.mjs';
import putPage from './server/api/putPage.mjs';
import restorePage from './server/api/restorePage.mjs';
import { getSiteThemeSettings, patchSiteTheme } from './server/api/siteTheme.mjs';
import getSiteSettings from './server/api/siteSettings.mjs';
import { patchSiteSeo } from './server/api/siteSeo.mjs';
import { getTemplates, createTemplate, getTemplate, putTemplate, deleteTemplate, patchDefaultTemplate } from './server/api/pageTemplates.mjs';
import { getSiteContactSettings, patchSiteContactSettings } from './server/api/siteContact.mjs';
import { deleteSiteCatalogCategory, deleteSiteCatalogProduct, getSiteCatalog, getSiteCatalogCategories, getSiteCatalogProducts, patchSiteCatalog, saveSiteCatalogCategory, saveSiteCatalogProduct } from './server/api/siteCatalog.mjs';
import { getSitePayments, patchSitePaymentSettings, patchSitePaymentActivation, deleteSitePaymentSecretKey } from './server/api/sitePayments.mjs';
import { getCheckout, getPaymentStatus, postPaymentStart } from './server/api/checkout.mjs';
import { getSiteOrders, getSiteOrder, postCompleteOrder, getPublicOrderStatus, postProdamusWebhook, getOrderNotifications, patchOrderNotifications } from './server/api/orders.mjs';
import { deleteSiteReview, getSiteReviews, patchSiteReview, postReview, postSiteReview } from './server/api/reviews.mjs';
import { deleteSiteMaterial, getSiteMaterial, getSiteMaterials, patchSiteMaterial, postSiteMaterial } from './server/api/materials.mjs';
import { deleteSiteMaterialSection, getSiteMaterialSections, patchSiteMaterialSection, postSiteMaterialSection } from './server/api/materialSections.mjs';
import { startOrderNotifications } from './server/notifications/orders.mjs';
import { postPasswordReset, postPasswordResetRequest } from './server/api/passwordRecovery.mjs';
import { postSiteInvitationAccept, postSiteInvitationLookup } from './server/api/siteInvitations.mjs';
import { configureCustomerAccess, getCustomerAccessPage } from './server/api/customerAccess.mjs';
import { CUSTOMER_ACCESS_PATH } from './server/authLink.mjs';
import getCustomerOrders from './server/api/customerOrders.mjs';
import getSiteAuthAppearance from './server/api/siteAuthAppearance.mjs';

const optionalSiteAuth = verifyAuthRedirect(false, { auth });

await createApp({
    configureApp(app) {
        configureHttpLogging(app);
        configureHealth(app);
        configureCustomerAccess(app);
    },
    logger: logger.child({ module: 'vyaz' }),
    auth,
    hasAccess,
    PORT: 3000,
    PAGE_TITLE: 'Oysite',
    LAYOUT_HTML: './admin/components/AdminDocument.jsx',
    LAYOUT_APP: './admin/components/AdminApplication.jsx',
    LAYOUT_AUTH: './admin/pages/SignInPage.jsx',
    routes: [
        {
            path: '/admin',
            isPrivate: true,
            disableSSR: true,
            title: 'Редактор Oysite',
            component: './admin/pages/EditorPage.jsx',
        },
        {
            path: '/admin/pages',
            isPrivate: true,
            disableSSR: true,
            title: 'Страницы Oysite',
            component: './admin/pages/PagesPage.jsx',
        },
        {
            path: '/admin/pages/new',
            isPrivate: true,
            disableSSR: true,
            title: 'Новая страница Oysite',
            component: './admin/pages/PageSettingsPage.jsx',
        },
        {
            path: '/admin/pages/:pageId/settings',
            isPrivate: true,
            disableSSR: true,
            title: 'Настройки страницы Oysite',
            component: './admin/pages/PageSettingsPage.jsx',
        },
        {
            path: '/admin/pages/trash',
            isPrivate: true,
            disableSSR: true,
            title: 'Корзина Oysite',
            component: './admin/pages/TrashPage.jsx',
        },
        {
            path: '/admin/catalog',
            isPrivate: true,
            disableSSR: true,
            title: 'Каталог Oysite',
            component: './admin/pages/SitePage.jsx',
        },
        {
            path: '/admin/payments',
            isPrivate: true,
            disableSSR: true,
            title: 'Платежи Oysite',
            component: './admin/pages/SitePaymentsPage.jsx',
        },
        {
            path: '/admin/orders',
            isPrivate: true,
            disableSSR: true,
            title: 'Заказы Oysite',
            component: './admin/pages/SiteOrdersPage.jsx',
        },
        {
            path: '/admin/reviews',
            isPrivate: true,
            disableSSR: true,
            title: 'Отзывы Oysite',
            component: './admin/pages/SiteReviewsPage.jsx',
        },
        {
            path: '/admin/materials/new',
            isPrivate: true,
            disableSSR: true,
            title: 'Новый материал Oysite',
            component: './admin/pages/SiteMaterialEditorPage.jsx',
        },
        {
            path: '/admin/materials/:id',
            isPrivate: true,
            disableSSR: true,
            title: 'Редактор материала Oysite',
            component: './admin/pages/SiteMaterialEditorPage.jsx',
        },
        {
            path: '/admin/materials',
            isPrivate: true,
            disableSSR: true,
            title: 'Материалы Oysite',
            component: './admin/pages/SiteMaterialsPage.jsx',
        },
        {
            path: '/admin/appearance',
            isPrivate: true,
            disableSSR: true,
            title: 'Оформление сайта Oysite',
            component: './admin/pages/SitePage.jsx',
        },
        {
            path: '/admin/contacts',
            isPrivate: true,
            disableSSR: true,
            title: 'Контакты Oysite',
            component: './admin/pages/SitePage.jsx',
        },
        {
            path: '/admin/templates',
            isPrivate: true,
            disableSSR: true,
            title: 'Шаблоны Oysite',
            component: './admin/pages/TemplatesPage.jsx',
        },
        {
            path: '/admin/templates/:templateId',
            isPrivate: true,
            disableSSR: true,
            title: 'Редактор шаблона Oysite',
            component: './admin/pages/EditorPage.jsx',
        },
        {
            path: '/admin/seo',
            isPrivate: true,
            disableSSR: true,
            title: 'SEO Oysite',
            component: './admin/pages/SitePage.jsx',
        },
        {
            path: '/admin/overview',
            isPrivate: true,
            disableSSR: true,
            title: 'Сайт Oysite',
            component: './admin/pages/SitePage.jsx',
        },
        {
            path: '/admin/preview',
            isPrivate: true,
            disableSSR: true,
            title: 'Предпросмотр Oysite',
            component: './admin/pages/PreviewPage.jsx',
        },
        {
            path: '/admin/pages/:pageId',
            isPrivate: true,
            disableSSR: true,
            title: 'Редактор Oysite',
            component: './admin/pages/EditorPage.jsx',
        },
    ],
    api: [
        [CUSTOMER_ACCESS_PATH.slice('/api'.length), { method: 'GET' }, getCustomerAccessPage],
        ['/customer-orders', { method: 'GET' }, (c) => optionalSiteAuth(c, () => getCustomerOrders(c))],
        ['/site/auth-appearance', { method: 'GET' }, getSiteAuthAppearance],
        ['/password-reset/request', { method: 'POST' }, postPasswordResetRequest],
        ['/password-reset', { method: 'POST' }, postPasswordReset],
        ['/site-invitations/lookup', { method: 'POST' }, postSiteInvitationLookup],
        ['/site-invitations/accept', { method: 'POST' }, postSiteInvitationAccept],
        ['/site/seo', { method: 'PATCH', private: true }, patchSiteSeo],
        ['/payments/prodamus/webhook', { method: 'POST' }, postProdamusWebhook],
        ['/payments/orders/:token', { method: 'GET' }, (c) => optionalSiteAuth(c, () => getPublicOrderStatus(c))],
        ['/site/orders', { method: 'GET', private: true }, getSiteOrders],
        ['/site/orders/:id', { method: 'GET', private: true }, getSiteOrder],
        ['/site/orders/:id/complete', { method: 'POST', private: true }, postCompleteOrder],
        ['/site/order-notifications', { method: 'GET', private: true }, getOrderNotifications],
        ['/site/order-notifications', { method: 'PATCH', private: true }, patchOrderNotifications],
        [
            '/payments/status',
            { method: 'GET' },
            getPaymentStatus,
        ],
        [
            '/payments/checkout',
            { method: 'GET' },
            (c) => optionalSiteAuth(c, () => getCheckout(c)),
        ],
        [
            '/payments/start',
            { method: 'POST' },
            (c) => optionalSiteAuth(c, () => postPaymentStart(c)),
        ],
        [
            '/reviews',
            { method: 'POST' },
            postReview,
        ],
        [
            '/media',
            { method: 'POST', private: true },
            postMedia,
        ],
        [
            '/media/:mediaId',
            { method: 'GET' },
            getMedia,
        ],
        [
            '/pages',
            { method: 'GET', private: true },
            getPage,
        ],
        [
            '/pages',
            { method: 'POST', private: true },
            postPage,
        ],
        [
            '/pages/:pageId/detail-template',
            { method: 'POST', private: true },
            postDetailTemplate,
        ],
        [
            '/pages/:pageId',
            { method: 'GET', private: true },
            getPage,
        ],
        [
            '/pages/:pageId',
            { method: 'PUT', private: true },
            putPage,
        ],
        [
            '/pages/:pageId',
            { method: 'PATCH', private: true },
            patchPage,
        ],
        [
            '/pages/:pageId',
            { method: 'DELETE', private: true },
            deletePage,
        ],
        [
            '/pages/:pageId/restore',
            { method: 'POST', private: true },
            restorePage,
        ],
        [
            '/site/theme',
            { method: 'GET', private: true },
            getSiteThemeSettings,
        ],
        [
            '/site/theme',
            { method: 'PATCH', private: true },
            patchSiteTheme,
        ],
        [
            '/site/settings',
            { method: 'GET', private: true },
            getSiteSettings,
        ],
        ['/templates', { method: 'GET', private: true }, getTemplates],
        ['/templates', { method: 'POST', private: true }, createTemplate],
        ['/templates/:templateId', { method: 'GET', private: true }, getTemplate],
        ['/templates/:templateId', { method: 'PUT', private: true }, putTemplate],
        ['/templates/:templateId', { method: 'DELETE', private: true }, deleteTemplate],
        ['/site/default-template', { method: 'PATCH', private: true }, patchDefaultTemplate],
        [
            '/site/contact',
            { method: 'GET', private: true },
            getSiteContactSettings,
        ],
        [
            '/site/contact',
            { method: 'PATCH', private: true },
            patchSiteContactSettings,
        ],
        [
            '/site/catalog',
            { method: 'GET', private: true },
            getSiteCatalog,
        ],
        [
            '/site/catalog',
            { method: 'PATCH', private: true },
            patchSiteCatalog,
        ],
        ['/site/catalog/categories', { method: 'GET', private: true }, getSiteCatalogCategories],
        ['/site/catalog/categories', { method: 'POST', private: true }, saveSiteCatalogCategory],
        ['/site/catalog/categories/:id', { method: 'PATCH', private: true }, saveSiteCatalogCategory],
        ['/site/catalog/categories/:id', { method: 'DELETE', private: true }, deleteSiteCatalogCategory],
        ['/site/catalog/products', { method: 'GET', private: true }, getSiteCatalogProducts],
        ['/site/catalog/products', { method: 'POST', private: true }, saveSiteCatalogProduct],
        ['/site/catalog/products/:id', { method: 'PATCH', private: true }, saveSiteCatalogProduct],
        ['/site/catalog/products/:id', { method: 'DELETE', private: true }, deleteSiteCatalogProduct],
        [
            '/site/payments',
            { method: 'GET', private: true },
            getSitePayments,
        ],
        [
            '/site/payments/:provider',
            { method: 'PATCH', private: true },
            patchSitePaymentSettings,
        ],
        [
            '/site/payments/:provider/secret-key',
            { method: 'DELETE', private: true },
            deleteSitePaymentSecretKey,
        ],
        [
            '/site/payments/:provider/activation',
            { method: 'PATCH', private: true },
            patchSitePaymentActivation,
        ],
        [
            '/site/reviews',
            { method: 'GET', private: true },
            getSiteReviews,
        ],
        [
            '/site/reviews',
            { method: 'POST', private: true },
            postSiteReview,
        ],
        [
            '/site/reviews/:id',
            { method: 'PATCH', private: true },
            patchSiteReview,
        ],
        [
            '/site/reviews/:id',
            { method: 'DELETE', private: true },
            deleteSiteReview,
        ],
        [
            '/site/material-sections',
            { method: 'GET', private: true },
            getSiteMaterialSections,
        ],
        [
            '/site/material-sections',
            { method: 'POST', private: true },
            postSiteMaterialSection,
        ],
        [
            '/site/material-sections/:id',
            { method: 'PATCH', private: true },
            patchSiteMaterialSection,
        ],
        [
            '/site/material-sections/:id',
            { method: 'DELETE', private: true },
            deleteSiteMaterialSection,
        ],
        [
            '/site/materials',
            { method: 'GET', private: true },
            getSiteMaterials,
        ],
        [
            '/site/materials',
            { method: 'POST', private: true },
            postSiteMaterial,
        ],
        [
            '/site/materials/:id',
            { method: 'GET', private: true },
            getSiteMaterial,
        ],
        [
            '/site/materials/:id',
            { method: 'PATCH', private: true },
            patchSiteMaterial,
        ],
        [
            '/site/materials/:id',
            { method: 'DELETE', private: true },
            deleteSiteMaterial,
        ],
        [
            '/site/preview',
            { method: 'GET', private: true },
            getSitePreview,
        ],
        [
            '/site/publish',
            { method: 'GET', private: true },
            getSitePublishStatus,
        ],
        [
            '/site/publish',
            { method: 'POST', private: true },
            startSitePublish,
        ],
        [
            '*',
            { method: 'GET', private: true },
            (c) => c.json({ error: 'Not found' }, 404),
        ],
    ].map(([path, options, handler]) => [path, options, withApiDiagnostics(handler, path)]),
}).catch((error) => {
    logger.fatal({ err: error, operation: 'createApp' }, 'Application startup failed');
    process.exitCode = 1;
});

if (!process.exitCode && process.argv.includes('--serve')) startOrderNotifications();
