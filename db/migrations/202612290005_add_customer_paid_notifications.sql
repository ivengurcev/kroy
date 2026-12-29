-- migrate:up
ALTER TABLE order_notifications DROP CONSTRAINT order_notifications_event_check,
    ADD CONSTRAINT order_notifications_event_check CHECK (event IN ('order.paid', 'order.customer.paid'));

-- migrate:down
ALTER TABLE order_notifications DROP CONSTRAINT order_notifications_event_check,
    ADD CONSTRAINT order_notifications_event_check CHECK (event = 'order.paid');
