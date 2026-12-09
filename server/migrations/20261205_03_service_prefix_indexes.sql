-- Service cleanup (2026-12-05): drop two non-unique indexes that are an exact left prefix of a
-- unique key on the same table. No foreign key uses them, no code or migration names them, and
-- lookups by service_order_id use the unique key instead (verified with EXPLAIN).
--   service_feedback.idx_service_feedback_order (service_order_id)
--     covered by unique_feedback_service (service_order_id, user_id)
--   service_order_refunds.idx_service_order_refund (service_order_id)
--     covered by uq_service_refund_method (service_order_id, refund_method)
-- Idempotent (IF EXISTS, MariaDB 10.4+). Independent of 20261205_01/_02.
-- Rollback:
--   ALTER TABLE service_feedback ADD INDEX idx_service_feedback_order (service_order_id);
--   ALTER TABLE service_order_refunds ADD INDEX idx_service_order_refund (service_order_id);

ALTER TABLE service_feedback DROP INDEX IF EXISTS idx_service_feedback_order;
ALTER TABLE service_order_refunds DROP INDEX IF EXISTS idx_service_order_refund;

