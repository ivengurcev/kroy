/**
 * @kroy-title Мои заказы
 * @kroy-category Системные
 * @kroy-contract customer-orders
 * @kroy-default-widget @kroy/customer-orders
 * @param {string} [props.title=Мои заказы] - Заголовок списка
 */
export default function prepareCustomerOrders({ props }) {
    return { title: props.title?.trim() || 'Мои заказы' };
}
