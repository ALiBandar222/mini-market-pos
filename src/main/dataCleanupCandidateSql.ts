import {
  settledCreditEligibilitySql,
  cleanupCashFinancialCategorySql
} from './dataCleanupCreditEligibility' /**
 * Shared historical cleanup eligibility calculations.
 *
 * Both preview and execution must use this same SQL.
 * The caller supplies the cutoff date as parameter $1.
 */
export const cleanupCandidateSql = `
WITH eligible_settled_credit_sales AS MATERIALIZED (
    ${settledCreditEligibilitySql}
  ),

  protected_drawers AS (
    SELECT id
    FROM cash_drawers
    WHERE status IS DISTINCT FROM 'closed'
       OR closed_at IS NULL
       OR closed_at >= $1::date
  ),

  protected_stock_movements AS MATERIALIZED (
      SELECT id AS stock_movement_id
      FROM stock_movements
      WHERE created_at >= $1::date

      UNION

      SELECT stock_movement_id
      FROM product_batch_movements
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM inventory_reconciliation_allocations
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM supplier_returns
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM supplier_return_corrections
      WHERE stock_movement_id IS NOT NULL

      UNION

      SELECT stock_movement_id
      FROM stock_movement_batch_additions

      UNION

      SELECT stock_movement_id
      FROM stock_movement_batch_allocations
  ),

  protected_sale_references AS MATERIALIZED (
    SELECT DISTINCT
      SPLIT_PART(sm.reason, '#', 2)::numeric AS sale_number
    FROM protected_stock_movements psm
    JOIN stock_movements sm ON sm.id = psm.stock_movement_id
    WHERE sm.reason ~
      '^(Sale|Voided Sale|Correction for Sale) #[0-9]+$'
  ),

  valid_sale_references AS MATERIALIZED (
    SELECT DISTINCT
      CASE
        WHEN sale_number BETWEEN 1 AND 9223372036854775807
        THEN sale_number::bigint
        ELSE NULL
      END AS sale_number
    FROM protected_sale_references
  ),

protected_sales AS (

    -- Offer receipts require verified modern ledger candidates.
    SELECT si.sale_id
    FROM sale_items si
    LEFT JOIN sale_offer_snapshots os
      ON os.sale_item_id = si.id
    WHERE (
      si.offer_id IS NOT NULL
      OR os.id IS NOT NULL
    )

    UNION

    SELECT s.id AS sale_id
    FROM sales s
    WHERE (
      s.customer_id IS NOT NULL
      OR EXISTS (
        SELECT 1
        FROM customer_debt_payments dp
        WHERE dp.sale_id = s.id
      )
    )
    AND NOT EXISTS (
      SELECT 1
      FROM eligible_settled_credit_sales ec
      WHERE ec.id = s.id
    )

    UNION

    SELECT si.sale_id
    FROM sale_batch_allocations sba
    JOIN sale_items si
      ON si.id = sba.sale_item_id
    WHERE sba.unit_cost_lbp IS NULL
       OR sba.unit_cost_lbp < 0
       OR sba.quantity IS NULL
       OR sba.quantity <= 0
       OR sba.created_at IS NULL

    UNION

    SELECT si.sale_id
    FROM sale_offer_component_allocations a
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE a.unit_cost_lbp IS NULL
       OR a.unit_cost_lbp < 0
       OR a.quantity IS NULL
       OR a.quantity <= 0
       OR a.created_at IS NULL

    UNION

    SELECT si.sale_id
    FROM sale_offer_correction_allocations a
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE a.unit_cost_lbp IS NULL
       OR a.unit_cost_lbp < 0
       OR a.quantity_change IS NULL
       OR a.created_at IS NULL

    UNION

    SELECT sal.sale_id
    FROM sale_offer_correction_allocations a
    JOIN sale_audit_logs sal
      ON sal.id = a.sale_audit_log_id
    WHERE a.unit_cost_lbp IS NULL
       OR a.unit_cost_lbp < 0
       OR a.quantity_change IS NULL
       OR a.created_at IS NULL

    UNION

    SELECT si.sale_id
    FROM product_batch_movements pbm
    JOIN sale_batch_allocations sba
      ON sba.id = pbm.source_id
    JOIN sale_items si
      ON si.id = sba.sale_item_id
    WHERE pbm.source_type = 'sale_batch_allocation'

    UNION

    SELECT sale_id
    FROM payments
    WHERE created_at >= $1::date

    UNION

    SELECT sale_id
    FROM customer_debt_payments
    WHERE created_at >= $1::date

    UNION

    SELECT sale_id
    FROM sale_audit_logs
    WHERE created_at >= $1::date

    UNION

    SELECT s.id AS sale_id
    FROM sales s
    JOIN protected_drawers pd
      ON pd.id = s.drawer_id

    UNION

    SELECT sale_id
    FROM cash_movements
    WHERE sale_id IS NOT NULL
      AND created_at >= $1::date

    UNION

    SELECT cdp.sale_id
    FROM customer_debt_payments cdp
    JOIN customer_debt_payment_audit cdpa
      ON cdpa.customer_debt_payment_id = cdp.id
    WHERE cdpa.created_at >= $1::date

    UNION

SELECT sale_id
FROM product_batch_movements
WHERE sale_id IS NOT NULL

    UNION

    SELECT cdp.sale_id
    FROM customer_debt_payments cdp
    JOIN protected_drawers pd
      ON pd.id = cdp.drawer_id

    UNION

    SELECT cm.sale_id
    FROM cash_movements cm
    JOIN protected_drawers pd
      ON pd.id = cm.drawer_id
    WHERE cm.sale_id IS NOT NULL

    UNION

    SELECT cdp.sale_id
    FROM customer_debt_payments cdp
    JOIN cash_movements cm
      ON cm.customer_debt_payment_id = cdp.id
    JOIN cash_drawers cd
      ON cd.id = cm.drawer_id
    WHERE cm.created_at >= $1::date
       OR cd.status IS DISTINCT FROM 'closed'
       OR cd.closed_at IS NULL
       OR cd.closed_at >= $1::date


           UNION

    SELECT cm.sale_id
    FROM expenses e
    JOIN cash_movements cm
      ON cm.id = e.cash_movement_id
    WHERE cm.sale_id IS NOT NULL

    UNION

    SELECT cdp.sale_id
    FROM expenses e
    JOIN cash_movements cm
      ON cm.id = e.cash_movement_id
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id

    UNION

    SELECT si.sale_id
    FROM sale_batch_allocations a
    JOIN sale_items si
      ON si.id = a.sale_item_id
    WHERE a.created_at >= $1::date

    UNION

    SELECT si.sale_id
    FROM sale_offer_snapshots os
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE os.created_at >= $1::date

    UNION

    SELECT si.sale_id
    FROM sale_offer_component_snapshots ocs
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE ocs.created_at >= $1::date

    UNION

    SELECT si.sale_id
    FROM sale_offer_component_allocations a
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    WHERE a.created_at >= $1::date


        UNION

    SELECT si.sale_id
    FROM sale_offer_correction_lines cl
    JOIN sale_items si
      ON si.id = cl.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = cl.sale_audit_log_id
    WHERE cl.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT sal.sale_id
    FROM sale_offer_correction_lines cl
    JOIN sale_items si
      ON si.id = cl.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = cl.sale_audit_log_id
    WHERE cl.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT si.sale_id
    FROM sale_offer_correction_allocations ca
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = ca.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = ca.sale_audit_log_id
    WHERE ca.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT sal.sale_id
    FROM sale_offer_correction_allocations ca
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = ca.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = ca.sale_audit_log_id
    WHERE ca.created_at >= $1::date
       OR si.sale_id <> sal.sale_id

    UNION

    SELECT cm.sale_id
    FROM cash_movements cm
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id
    WHERE cm.sale_id IS NOT NULL
      AND cm.sale_id <> cdp.sale_id

    UNION

    SELECT cdp.sale_id
    FROM cash_movements cm
    JOIN customer_debt_payments cdp
      ON cdp.id = cm.customer_debt_payment_id
    WHERE cm.sale_id IS NOT NULL
      AND cm.sale_id <> cdp.sale_id

    UNION

    SELECT cm.sale_id
    FROM cash_movements cm
    WHERE cm.sale_id IS NOT NULL
      AND (
       (
  cm.customer_debt_payment_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM eligible_settled_credit_sales ec
    WHERE ec.id = cm.sale_id
  )
)
OR cm.movement_type IS NULL
        OR cm.movement_type NOT IN ('sale_payment', 'change_returned')
        OR cm.currency IS NULL
        OR cm.currency NOT IN ('USD', 'LBP')
        OR cm.direction IS NULL
        OR cm.direction NOT IN ('IN', 'OUT')
        OR cm.amount IS NULL
        OR cm.amount < 0
        OR cm.drawer_id IS NULL
        OR cm.user_id IS NULL
      )

    UNION

   SELECT cdp.sale_id
FROM cash_movements cm
JOIN customer_debt_payments cdp
  ON cdp.id = cm.customer_debt_payment_id
WHERE NOT EXISTS (
  SELECT 1
  FROM eligible_settled_credit_sales ec
  WHERE ec.id = cdp.sale_id
)

UNION

SELECT s.id AS sale_id
FROM valid_sale_references vsr
    JOIN sales s ON s.sale_number = vsr.sale_number
  ),

  classified_sales AS (
    SELECT
      s.id,
      CASE
        WHEN s.payment_status IN (
          'unpaid', 'partially_paid'
        )
        THEN 'outstanding'

        WHEN ps.sale_id IS NOT NULL
        THEN 'recent_activity'

        WHEN s.payment_status = 'paid'
        THEN 'candidate'

        ELSE 'other'
      END AS cleanup_status

    FROM sales s
    LEFT JOIN protected_sales ps
      ON ps.sale_id = s.id

    WHERE s.created_at < $1::date
  ),
  candidate_sales AS MATERIALIZED (
    SELECT id
    FROM classified_sales
    WHERE cleanup_status = 'candidate'
  ),

  candidate_debt_payment_records AS MATERIALIZED (
    SELECT cdp.id
    FROM customer_debt_payments cdp
    JOIN candidate_sales cs
      ON cs.id = cdp.sale_id
  ),

  retained_debt_payment_records AS MATERIALIZED (
    SELECT cdp.*
    FROM customer_debt_payments cdp
    WHERE NOT EXISTS (
      SELECT 1
      FROM candidate_debt_payment_records cp
      WHERE cp.id = cdp.id
    )
  ),

  original_debt_payment_totals AS MATERIALIZED (
    SELECT
      sale_id,
      customer_id,
      SUM(total_lbp_equivalent) AS paid_lbp
    FROM customer_debt_payments
    GROUP BY sale_id, customer_id
  ),

  simulated_debt_payment_totals AS MATERIALIZED (
    SELECT
      sale_id,
      customer_id,
      SUM(total_lbp_equivalent) AS paid_lbp
    FROM retained_debt_payment_records
    GROUP BY sale_id, customer_id
  ),

  original_outstanding_receipts AS MATERIALIZED (
    SELECT
      s.id AS sale_id,
      s.customer_id,
      s.payment_status,
      s.total_lbp,
      GREATEST(
        s.total_lbp - COALESCE(p.paid_lbp, 0),
        0
      ) AS outstanding_lbp
    FROM sales s
    LEFT JOIN original_debt_payment_totals p
      ON p.sale_id = s.id
      AND p.customer_id = s.customer_id
    WHERE s.payment_status IN (
      'unpaid', 'partially_paid'
    )
  ),

  simulated_outstanding_receipts AS MATERIALIZED (
    SELECT
      s.id AS sale_id,
      s.customer_id,
      s.payment_status,
      s.total_lbp,
      GREATEST(
        s.total_lbp - COALESCE(p.paid_lbp, 0),
        0
      ) AS outstanding_lbp
    FROM sales s
    LEFT JOIN simulated_debt_payment_totals p
      ON p.sale_id = s.id
      AND p.customer_id = s.customer_id
    WHERE s.payment_status IN (
      'unpaid', 'partially_paid'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM candidate_sales cs
      WHERE cs.id = s.id
    )
  ),

  original_customer_balances AS MATERIALIZED (
    SELECT
      c.id AS customer_id,
      COALESCE(
        SUM(r.outstanding_lbp), 0
      ) AS outstanding_lbp
    FROM customers c
    LEFT JOIN original_outstanding_receipts r
      ON r.customer_id = c.id
    GROUP BY c.id
  ),

  simulated_customer_balances AS MATERIALIZED (
    SELECT
      c.id AS customer_id,
      COALESCE(
        SUM(r.outstanding_lbp), 0
      ) AS outstanding_lbp
    FROM customers c
    LEFT JOIN simulated_outstanding_receipts r
      ON r.customer_id = c.id
    GROUP BY c.id
  ),

  customer_debt_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM customers
      ) AS total_customers,

      (
        SELECT COUNT(*)::int
        FROM original_customer_balances
        WHERE outstanding_lbp > 0
      ) AS original_customers_with_debt,

      (
        SELECT COUNT(*)::int
        FROM simulated_customer_balances
        WHERE outstanding_lbp > 0
      ) AS simulated_customers_with_debt,

      (
        SELECT COUNT(*)::int
        FROM original_outstanding_receipts
      ) AS original_outstanding_receipts,

      (
        SELECT COUNT(*)::int
        FROM simulated_outstanding_receipts
      ) AS simulated_outstanding_receipts,

      (
        SELECT COALESCE(
          SUM(outstanding_lbp), 0
        )::text
        FROM original_outstanding_receipts
      ) AS original_outstanding_debt_lbp,

      (
        SELECT COALESCE(
          SUM(outstanding_lbp), 0
        )::text
        FROM simulated_outstanding_receipts
      ) AS simulated_outstanding_debt_lbp,

      (
        SELECT COUNT(*)::int
        FROM candidate_debt_payment_records
      ) AS candidate_debt_payments,

      (
        SELECT COUNT(*)::int
        FROM retained_debt_payment_records
      ) AS retained_debt_payments,

      (
        SELECT COUNT(*)::int
        FROM original_customer_balances o
        FULL OUTER JOIN simulated_customer_balances s
          ON s.customer_id = o.customer_id
        WHERE o.customer_id IS NULL
           OR s.customer_id IS NULL
           OR o.outstanding_lbp IS DISTINCT FROM
              s.outstanding_lbp
      ) AS customer_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM original_outstanding_receipts o
        FULL OUTER JOIN simulated_outstanding_receipts s
          ON s.sale_id = o.sale_id
        WHERE o.sale_id IS NULL
           OR s.sale_id IS NULL
           OR o.customer_id IS DISTINCT FROM s.customer_id
           OR o.payment_status IS DISTINCT FROM s.payment_status
           OR o.total_lbp IS DISTINCT FROM s.total_lbp
           OR o.outstanding_lbp IS DISTINCT FROM s.outstanding_lbp
      ) AS receipt_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM customer_debt_payments cdp
        JOIN original_outstanding_receipts r
          ON r.sale_id = cdp.sale_id
        WHERE NOT EXISTS (
          SELECT 1
          FROM retained_debt_payment_records p
          WHERE p.id = cdp.id
        )
      ) AS missing_outstanding_payments,

      (
        SELECT COUNT(*)::int
        FROM retained_debt_payment_records p
        LEFT JOIN sales s
          ON s.id = p.sale_id
        LEFT JOIN candidate_sales cs
          ON cs.id = p.sale_id
        WHERE s.id IS NULL
           OR cs.id IS NOT NULL
      ) AS orphan_retained_payments
  ),


  candidate_sale_items AS MATERIALIZED (
    SELECT si.id
    FROM sale_items si
    JOIN candidate_sales cs
      ON cs.id = si.sale_id
  ),

  candidate_fifo_allocations AS MATERIALIZED (
    SELECT a.id, a.batch_id
    FROM sale_batch_allocations a
    JOIN candidate_sale_items csi
      ON csi.id = a.sale_item_id
  ),

    candidate_offer_snapshots AS MATERIALIZED (
    SELECT os.id
    FROM sale_offer_snapshots os
    JOIN sale_items si ON si.id = os.sale_item_id
    JOIN candidate_sales cs ON cs.id = si.sale_id
  ),

  candidate_offer_components AS MATERIALIZED (
    SELECT ocs.id
    FROM sale_offer_component_snapshots ocs
    JOIN candidate_offer_snapshots os ON os.id = ocs.snapshot_id
  ),

  candidate_offer_allocations AS MATERIALIZED (
    SELECT a.id, a.batch_id
    FROM sale_offer_component_allocations a
    JOIN candidate_offer_components ocs ON ocs.id = a.component_snapshot_id
  ),

    fifo_archive_candidates AS MATERIALIZED (
    SELECT
a.id AS allocation_id,
'sale_batch_allocation'::text AS source_type,
'standard_sale_allocation'::text AS source_kind,
a.batch_id,
      si.sale_id,
      pb.product_id,
      pb.remaining_quantity,
      a.quantity,
      a.unit_cost_lbp,
      a.quantity * a.unit_cost_lbp AS total_cost_lbp,
      a.created_at,
      EXTRACT(
        YEAR FROM a.created_at
        AT TIME ZONE 'Asia/Beirut'
      )::integer AS archive_year

    FROM candidate_fifo_allocations cfa

    JOIN sale_batch_allocations a
      ON a.id = cfa.id

    JOIN sale_items si
      ON si.id = a.sale_item_id

JOIN product_batches pb
  ON pb.id = a.batch_id

UNION ALL

SELECT
  a.id AS allocation_id,
  'sale_offer_component_allocation'::text AS source_type,
  'offer_sale_allocation'::text AS source_kind,
  a.batch_id,
  si.sale_id,
  pb.product_id,
  pb.remaining_quantity,
  a.quantity,
  a.unit_cost_lbp,
  a.quantity * a.unit_cost_lbp AS total_cost_lbp,
  a.created_at,
  EXTRACT(
    YEAR FROM a.created_at
    AT TIME ZONE 'Asia/Beirut'
  )::integer AS archive_year

FROM candidate_offer_allocations coa
JOIN sale_offer_component_allocations a
  ON a.id = coa.id
JOIN sale_offer_component_snapshots ocs
  ON ocs.id = a.component_snapshot_id
JOIN sale_offer_snapshots os
  ON os.id = ocs.snapshot_id
JOIN sale_items si
  ON si.id = os.sale_item_id
JOIN product_batches pb
  ON pb.id = a.batch_id
),

  fifo_archive_groups AS MATERIALIZED (
    SELECT
      batch_id,
      product_id,
     archive_year,
source_kind,
remaining_quantity,

      COUNT(*)::bigint AS original_record_count,

      SUM(quantity) AS quantity_removed,

      SUM(total_cost_lbp) AS removed_cost_lbp,

      MIN(created_at) AS first_movement_at,

      MAX(created_at) AS last_movement_at

    FROM fifo_archive_candidates

    GROUP BY
      batch_id,
      product_id,
      archive_year,
      source_kind,
      remaining_quantity
  ),

  original_fifo_totals AS (
    SELECT
      batch_id,
      COUNT(*)::bigint AS allocation_count,
      SUM(quantity) AS total_quantity,
      SUM(total_cost_lbp) AS total_cost
    FROM fifo_archive_candidates
    GROUP BY batch_id
  ),

  archived_fifo_totals AS (
    SELECT
      batch_id,
      SUM(original_record_count) AS allocation_count,
      SUM(quantity_removed) AS total_quantity,
      SUM(removed_cost_lbp) AS total_cost
    FROM fifo_archive_groups
    GROUP BY batch_id
  ),

  fifo_archive_comparison AS (
    SELECT
      COALESCE(o.batch_id, a.batch_id) AS batch_id,

      o.allocation_count AS original_allocation_count,

      a.allocation_count AS archived_allocation_count,

      o.total_quantity AS original_quantity,

      a.total_quantity AS archived_quantity,

      o.total_cost AS original_cost,

      a.total_cost AS archived_cost

    FROM original_fifo_totals o

    FULL OUTER JOIN archived_fifo_totals a
      ON a.batch_id = o.batch_id
  ),

  existing_fifo_archive_rows AS MATERIALIZED (
    SELECT
      a.*,
      r.status AS cleanup_status,

      CASE
        WHEN r.status IS DISTINCT FROM 'completed'
OR a.source_kind IS NULL
OR a.source_kind NOT IN (
  'standard_sale_allocation',
  'offer_sale_allocation'
)
            OR a.movement_type IS DISTINCT FROM 'sale'
          OR a.original_record_count <= 0
          OR a.quantity_removed IS NULL
          OR a.quantity_removed <= 0
          OR a.quantity_restored IS DISTINCT FROM 0::numeric
          OR a.net_quantity_change IS DISTINCT FROM -a.quantity_removed
          OR a.removed_cost_lbp IS NULL
          OR a.removed_cost_lbp < 0
          OR a.restored_cost_lbp IS DISTINCT FROM 0::numeric
          OR a.first_movement_at > a.last_movement_at
          OR a.last_movement_at >= r.cutoff_at
          OR EXTRACT(
            YEAR FROM a.first_movement_at
            AT TIME ZONE 'Asia/Beirut'
          )::integer IS DISTINCT FROM a.archive_year
          OR EXTRACT(
            YEAR FROM a.last_movement_at
            AT TIME ZONE 'Asia/Beirut'
          )::integer IS DISTINCT FROM a.archive_year
          OR p.id IS NULL
          OR (
            a.purchase_item_id IS NOT NULL
            AND spi.id IS NULL
          )
          OR (
            b.id IS NOT NULL
            AND (
              b.product_id IS DISTINCT FROM a.product_id
              OR b.purchase_item_id IS DISTINCT FROM a.purchase_item_id
            )
          )
        THEN true
        ELSE false
      END AS is_invalid

    FROM archived_batch_movements a

    LEFT JOIN data_cleanup_runs r
      ON r.id = a.cleanup_run_id

    LEFT JOIN products p
      ON p.id = a.product_id

    LEFT JOIN product_batches b
      ON b.id = a.original_batch_id

    LEFT JOIN supplier_purchase_items spi
      ON spi.id = a.purchase_item_id
  ),

  existing_fifo_archive_totals AS MATERIALIZED (
    SELECT
      original_batch_id AS batch_id,
      SUM(original_record_count) AS represented_count,
      SUM(quantity_removed - quantity_restored) AS quantity,
      SUM(removed_cost_lbp - restored_cost_lbp) AS total_cost

    FROM existing_fifo_archive_rows

    WHERE cleanup_status = 'completed'
AND source_kind IN (
  'standard_sale_allocation',
  'offer_sale_allocation'
)
        AND movement_type = 'sale'

    GROUP BY original_batch_id
  ),

live_fifo_allocations AS MATERIALIZED (
    SELECT
      id,
      'sale_batch_allocation'::text AS source_type,
      batch_id,
      quantity,
      unit_cost_lbp
    FROM sale_batch_allocations

    UNION ALL

    SELECT
      id,
      'sale_offer_component_allocation'::text AS source_type,
      batch_id,
      quantity,
      unit_cost_lbp
    FROM sale_offer_component_allocations
  ),

  original_live_fifo_totals AS MATERIALIZED (
    SELECT
      batch_id,
      COUNT(*)::bigint AS represented_count,
      SUM(quantity) AS quantity,
      SUM(quantity * unit_cost_lbp) AS total_cost

    FROM live_fifo_allocations

    GROUP BY batch_id
  ),

  retained_live_fifo_totals AS MATERIALIZED (
    SELECT
      a.batch_id,
      COUNT(*)::bigint AS represented_count,
      SUM(a.quantity) AS quantity,
      SUM(a.quantity * a.unit_cost_lbp) AS total_cost

    FROM live_fifo_allocations a

    WHERE NOT EXISTS (
      SELECT 1
      FROM fifo_archive_candidates c
      WHERE c.allocation_id = a.id
        AND c.source_type = a.source_type
    )

    GROUP BY a.batch_id
  ),

  global_original_fifo_totals AS MATERIALIZED (
    SELECT
      batch_id,
      SUM(represented_count) AS represented_count,
      SUM(quantity) AS quantity,
      SUM(total_cost) AS total_cost

    FROM (
      SELECT *
      FROM original_live_fifo_totals

      UNION ALL

      SELECT *
      FROM existing_fifo_archive_totals
    ) combined

    GROUP BY batch_id
  ),

  global_simulated_fifo_totals AS MATERIALIZED (
    SELECT
      batch_id,
      SUM(represented_count) AS represented_count,
      SUM(quantity) AS quantity,
      SUM(total_cost) AS total_cost

    FROM (
      SELECT *
      FROM retained_live_fifo_totals

      UNION ALL

      SELECT *
      FROM existing_fifo_archive_totals

      UNION ALL

      SELECT
        batch_id,
        original_record_count,
        quantity_removed,
        removed_cost_lbp

      FROM fifo_archive_groups
    ) combined

    GROUP BY batch_id
  ),

  global_fifo_comparison AS MATERIALIZED (
    SELECT
      COALESCE(o.batch_id, s.batch_id) AS batch_id,

      o.represented_count IS DISTINCT FROM
        s.represented_count AS count_mismatch,

      o.quantity IS DISTINCT FROM
        s.quantity AS quantity_mismatch,

      o.total_cost IS DISTINCT FROM
        s.total_cost AS cost_mismatch

    FROM global_original_fifo_totals o

    FULL OUTER JOIN global_simulated_fifo_totals s
      ON s.batch_id = o.batch_id
  ),

  global_fifo_integrity_stats AS MATERIALIZED (
    SELECT
      (
  SELECT COUNT(*)::int
  FROM live_fifo_allocations
) AS original_live_allocations,

      (
        SELECT COUNT(*)::int
        FROM existing_fifo_archive_rows
      ) AS existing_archive_summaries,

      (
        SELECT COALESCE(SUM(original_record_count), 0)::bigint
        FROM existing_fifo_archive_rows
        WHERE cleanup_status = 'completed'
AND source_kind IN (
  'standard_sale_allocation',
  'offer_sale_allocation'
)
            AND movement_type = 'sale'
      ) AS existing_archived_allocations,

      (
        SELECT COUNT(*)::int
        FROM existing_fifo_archive_rows
        WHERE is_invalid
      ) AS invalid_existing_archive_summaries,

      (
        SELECT COUNT(*)::int
        FROM existing_fifo_archive_rows
        WHERE cleanup_status IS DISTINCT FROM 'completed'
      ) AS uncompleted_archive_summaries,

      (
        SELECT COALESCE(SUM(represented_count), 0)::bigint
        FROM global_original_fifo_totals
      ) AS original_represented_allocations,

      (
        SELECT COALESCE(SUM(represented_count), 0)::bigint
        FROM global_simulated_fifo_totals
      ) AS simulated_represented_allocations,

      (
        SELECT COALESCE(SUM(represented_count), 0)::bigint
        FROM retained_live_fifo_totals
      ) AS retained_live_allocations,

      (
        SELECT COUNT(*)::int
        FROM global_fifo_comparison
        WHERE count_mismatch
      ) AS global_allocation_count_mismatches,

      (
        SELECT COUNT(*)::int
        FROM global_fifo_comparison
        WHERE quantity_mismatch
      ) AS global_quantity_mismatches,

      (
        SELECT COUNT(*)::int
        FROM global_fifo_comparison
        WHERE cost_mismatch
      ) AS global_cost_mismatches
  ),

  fifo_compaction_stats AS (
    SELECT
(
  SELECT COUNT(*)::int
  FROM fifo_archive_candidates
) AS candidate_allocations,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_groups
      ) AS archive_summary_records,

      (
        SELECT COALESCE(
          SUM(original_record_count), 0
        )::int
        FROM fifo_archive_groups
      ) AS represented_allocations,

      (
        SELECT COUNT(DISTINCT batch_id)::int
        FROM fifo_archive_candidates
      ) AS affected_batches,

      (
        SELECT COUNT(DISTINCT batch_id)::int
        FROM fifo_archive_candidates
        WHERE remaining_quantity > 0
      ) AS affected_active_batches,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_candidates
        WHERE remaining_quantity > 0
      ) AS active_batch_allocations,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_groups
        WHERE remaining_quantity > 0
      ) AS active_batch_archive_records,

      (
        SELECT COALESCE(SUM(quantity), 0)::text
        FROM fifo_archive_candidates
      ) AS original_quantity_removed,

      (
        SELECT COALESCE(SUM(quantity_removed), 0)::text
        FROM fifo_archive_groups
      ) AS archived_quantity_removed,

      (
        SELECT COALESCE(SUM(total_cost_lbp), 0)::text
        FROM fifo_archive_candidates
      ) AS original_cost_lbp,

      (
        SELECT COALESCE(SUM(removed_cost_lbp), 0)::text
        FROM fifo_archive_groups
      ) AS archived_cost_lbp,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_comparison
        WHERE original_allocation_count
          IS DISTINCT FROM archived_allocation_count
      ) AS allocation_count_mismatches,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_comparison
        WHERE original_quantity
          IS DISTINCT FROM archived_quantity
      ) AS quantity_mismatches,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_comparison
        WHERE original_cost
          IS DISTINCT FROM archived_cost
      ) AS cost_mismatches,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_candidates
        WHERE quantity IS NULL
           OR quantity <= 0
           OR unit_cost_lbp IS NULL
           OR unit_cost_lbp < 0
           OR created_at IS NULL
           OR created_at >= $1::date
      ) AS invalid_allocations,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_groups
        WHERE first_movement_at IS NULL
           OR last_movement_at IS NULL
           OR first_movement_at > last_movement_at
           OR archive_year IS NULL
           OR archive_year <= 0
      ) AS invalid_archive_periods,

      (
        SELECT COUNT(DISTINCT f.allocation_id)::int
        FROM fifo_archive_candidates f
        JOIN product_batch_movements pbm
          ON pbm.sale_id = f.sale_id

        WHERE pbm.movement_type IN (
          'sale',
          'sale_correction',
          'voided_sale'
        )
      ) + (
SELECT COUNT(DISTINCT (f.source_type, f.allocation_id))::int
        FROM fifo_archive_candidates f
        JOIN product_batch_movements pbm
          ON pbm.source_id = f.allocation_id
AND pbm.source_type = f.source_type
      ) AS ledger_conflicts,

(
  SELECT COUNT(*)::int
  FROM fifo_archive_candidates
) - (
  SELECT COUNT(*)::int
  FROM fifo_archive_groups
) AS net_records_removed
  ),

  candidate_cash_links AS MATERIALIZED (
    SELECT cm.id, TRUE AS direct_link, FALSE AS debt_link
    FROM cash_movements cm
    JOIN candidate_sales cs ON cs.id = cm.sale_id
    UNION ALL
    SELECT cm.id, FALSE AS direct_link, TRUE AS debt_link
    FROM cash_movements cm
    JOIN customer_debt_payments cdp ON cdp.id = cm.customer_debt_payment_id
    JOIN candidate_sales cs ON cs.id = cdp.sale_id
  ),

  candidate_cash_stats AS MATERIALIZED (
    SELECT COUNT(*) FILTER (WHERE direct_link)::int AS direct_count,
      COUNT(*) FILTER (WHERE debt_link)::int AS debt_count,
      COUNT(DISTINCT id)::int AS unique_count
    FROM candidate_cash_links
  ),

  cash_compaction_candidates AS MATERIALIZED (
    SELECT cm.id, cm.drawer_id, cm.user_id, cm.created_at,
      cm.movement_type, cm.currency, cm.direction, cm.amount,
   ${cleanupCashFinancialCategorySql} AS financial_category,
(cm.created_at IS NULL OR cm.created_at >= $1::date
       OR (
  cm.customer_debt_payment_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM eligible_settled_credit_sales ec
    WHERE ec.id = cm.sale_id
  )
)
OR cm.movement_type IS NULL
        OR cm.movement_type NOT IN ('sale_payment', 'change_returned')
        OR cm.currency IS NULL OR cm.currency NOT IN ('USD', 'LBP')
        OR cm.direction IS NULL OR cm.direction NOT IN ('IN', 'OUT')
        OR cm.amount IS NULL OR cm.amount < 0
        OR cm.drawer_id IS NULL OR cm.user_id IS NULL
        OR cd.id IS NULL OR cd.status IS DISTINCT FROM 'closed'
        OR cd.closed_at IS NULL OR cd.closed_at >= $1::date
        OR EXISTS (SELECT 1 FROM expenses e WHERE e.cash_movement_id = cm.id)
      ) AS invalid_candidate
    FROM cash_movements cm
    JOIN (SELECT DISTINCT id FROM candidate_cash_links) links ON links.id = cm.id
    LEFT JOIN cash_drawers cd ON cd.id = cm.drawer_id
  ),

  cash_archive_groups AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      EXTRACT(
        YEAR FROM created_at AT TIME ZONE 'Asia/Beirut'
      )::int AS archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      COUNT(*) AS original_count,
      SUM(amount) AS total_amount
    FROM cash_compaction_candidates
    WHERE NOT invalid_candidate
    GROUP BY
      drawer_id,
      user_id,
      EXTRACT(
        YEAR FROM created_at AT TIME ZONE 'Asia/Beirut'
      )::int,
      movement_type,
      currency,
      direction,
      financial_category
  ),

  cash_compaction_stats AS (
    SELECT COUNT(*)::int AS archive_summary_records,
      COUNT(DISTINCT drawer_id)::int AS drawers_requiring_compaction,
      COALESCE(SUM(original_count), 0)::int AS candidate_movements,
      (SELECT COUNT(*)::int FROM cash_compaction_candidates WHERE invalid_candidate) AS invalid_candidate_movements,
      (SELECT COUNT(*)::int FROM cash_movements) AS original_movements
    FROM cash_archive_groups
  ),
  existing_cash_archive_rows AS MATERIALIZED (
    SELECT
      acm.id,
      acm.cleanup_run_id,
      acm.drawer_id,
      acm.user_id,
      acm.archive_year,
      acm.movement_type,
      acm.currency,
      acm.direction,
      acm.financial_category,
      acm.total_amount,
      acm.original_record_count,
      acm.first_movement_at,
      acm.last_movement_at,
      dcr.status AS cleanup_status,

      (
        acm.drawer_id IS NULL
        OR cd.id IS NULL
        OR acm.user_id IS NULL
        OR u.id IS NULL
        OR acm.archive_year IS NULL
        OR acm.archive_year <= 0
        OR acm.movement_type IS NULL
        OR acm.movement_type NOT IN (
          'sale_payment',
          'change_returned'
        )
        OR acm.currency IS NULL
        OR acm.currency NOT IN ('USD', 'LBP')
        OR acm.direction IS NULL
        OR acm.direction NOT IN ('IN', 'OUT')
        OR acm.financial_category IS NULL
        OR acm.financial_category NOT IN (
          'void_reversal',
          'correction_settlement',
          'customer_debt_repayment',
          'other'
        )
        OR acm.total_amount IS NULL
        OR acm.total_amount < 0
        OR acm.original_record_count IS NULL
        OR acm.original_record_count <= 0
        OR acm.first_movement_at IS NULL
        OR acm.last_movement_at IS NULL
        OR acm.first_movement_at > acm.last_movement_at
        OR acm.archive_year IS DISTINCT FROM
          EXTRACT(
            YEAR FROM acm.first_movement_at
              AT TIME ZONE 'Asia/Beirut'
          )::int
        OR acm.archive_year IS DISTINCT FROM
          EXTRACT(
            YEAR FROM acm.last_movement_at
              AT TIME ZONE 'Asia/Beirut'
          )::int
        OR dcr.id IS NULL
        OR acm.last_movement_at >= dcr.cutoff_at
      ) AS invalid_archive

    FROM archived_cash_movements acm

    LEFT JOIN data_cleanup_runs dcr
      ON dcr.id = acm.cleanup_run_id

    LEFT JOIN cash_drawers cd
      ON cd.id = acm.drawer_id

    LEFT JOIN users u
      ON u.id = acm.user_id
  ),

  completed_cash_archive_rows AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      total_amount,
      original_record_count AS represented_count
    FROM existing_cash_archive_rows
    WHERE cleanup_status = 'completed'
  ),

  existing_cash_archive_stats AS MATERIALIZED (
    SELECT
      COUNT(*) FILTER (
        WHERE cleanup_status = 'completed'
      )::int AS existing_archive_summaries,

      COALESCE(
        SUM(original_record_count) FILTER (
          WHERE cleanup_status = 'completed'
        ),
        0
      )::int AS existing_archived_original_movements,

      COUNT(*) FILTER (
        WHERE invalid_archive
      )::int AS invalid_existing_archive_summaries,

      COUNT(*) FILTER (
        WHERE cleanup_status IS DISTINCT FROM 'completed'
      )::int AS uncompleted_archive_summaries

    FROM existing_cash_archive_rows
  ),

  live_cash_integrity_rows AS MATERIALIZED (
    SELECT
      cm.id,
      cm.drawer_id,
      cm.user_id,
      EXTRACT(
        YEAR FROM cm.created_at AT TIME ZONE 'Asia/Beirut'
      )::int AS archive_year,
      cm.movement_type,
      cm.currency,
      cm.direction,
      cm.amount,
     ${cleanupCashFinancialCategorySql} AS financial_category,
      1::bigint AS represented_count
    FROM cash_movements cm
  ),

  original_cash_integrity_rows AS MATERIALIZED (
    SELECT
      id,
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      amount,
      financial_category,
      represented_count
    FROM live_cash_integrity_rows

    UNION ALL

    SELECT
      NULL::bigint AS id,
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      total_amount AS amount,
      financial_category,
      represented_count
    FROM completed_cash_archive_rows
  ),

  retained_cash_integrity_rows AS MATERIALIZED (
    SELECT o.*
    FROM live_cash_integrity_rows o
    WHERE NOT EXISTS (
      SELECT 1
      FROM cash_compaction_candidates c
      WHERE c.id = o.id
        AND NOT c.invalid_candidate
    )
  ),

  simulated_cash_integrity_rows AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      amount AS total_amount,
      represented_count
    FROM retained_cash_integrity_rows

    UNION ALL

    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      total_amount,
      original_count AS represented_count
    FROM cash_archive_groups

    UNION ALL

    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      total_amount,
      represented_count
    FROM completed_cash_archive_rows
  ),

  original_drawer_cash_totals AS MATERIALIZED (
    SELECT
      cd.id AS drawer_id,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'IN'
      ), 0) AS usd_in,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'OUT'
      ), 0) AS usd_out,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'IN'
      ), 0) AS lbp_in,

      COALESCE(SUM(cm.amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'OUT'
      ), 0) AS lbp_out

    FROM cash_drawers cd
    LEFT JOIN original_cash_integrity_rows cm
      ON cm.drawer_id = cd.id
    GROUP BY cd.id
  ),

  simulated_drawer_cash_totals AS MATERIALIZED (
    SELECT
      cd.id AS drawer_id,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'IN'
      ), 0) AS usd_in,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'USD'
          AND cm.direction = 'OUT'
      ), 0) AS usd_out,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'IN'
      ), 0) AS lbp_in,

      COALESCE(SUM(cm.total_amount) FILTER (
        WHERE cm.currency = 'LBP'
          AND cm.direction = 'OUT'
      ), 0) AS lbp_out

    FROM cash_drawers cd
    LEFT JOIN simulated_cash_integrity_rows cm
      ON cm.drawer_id = cd.id
    GROUP BY cd.id
  ),

  drawer_cash_comparison AS MATERIALIZED (
    SELECT
      o.drawer_id,

      o.usd_in IS DISTINCT FROM s.usd_in
        AS usd_in_mismatch,

      o.usd_out IS DISTINCT FROM s.usd_out
        AS usd_out_mismatch,

      o.lbp_in IS DISTINCT FROM s.lbp_in
        AS lbp_in_mismatch,

      o.lbp_out IS DISTINCT FROM s.lbp_out
        AS lbp_out_mismatch,

      (
        cd.opening_usd + o.usd_in - o.usd_out
      ) IS DISTINCT FROM (
        cd.opening_usd + s.usd_in - s.usd_out
      ) AS usd_balance_mismatch,

      (
        cd.opening_lbp + o.lbp_in - o.lbp_out
      ) IS DISTINCT FROM (
        cd.opening_lbp + s.lbp_in - s.lbp_out
      ) AS lbp_balance_mismatch

    FROM original_drawer_cash_totals o
    JOIN simulated_drawer_cash_totals s
      ON s.drawer_id = o.drawer_id
    JOIN cash_drawers cd
      ON cd.id = o.drawer_id
  ),

  original_cash_financial_groups AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      SUM(amount) AS total_amount,
      SUM(represented_count)::numeric AS represented_count
    FROM original_cash_integrity_rows
    GROUP BY
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category
  ),

  simulated_cash_financial_groups AS MATERIALIZED (
    SELECT
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category,
      SUM(total_amount) AS total_amount,
      SUM(represented_count)::numeric AS represented_count
    FROM simulated_cash_integrity_rows
    GROUP BY
      drawer_id,
      user_id,
      archive_year,
      movement_type,
      currency,
      direction,
      financial_category
  ),

  cash_integrity_stats AS MATERIALIZED (
    SELECT

      (
        SELECT COUNT(*)::int
        FROM live_cash_integrity_rows
      ) AS original_live_movements,

      (
        SELECT existing_archive_summaries
        FROM existing_cash_archive_stats
      ) AS existing_archive_summaries,

      (
        SELECT existing_archived_original_movements
        FROM existing_cash_archive_stats
      ) AS existing_archived_original_movements,

      (
        SELECT COUNT(*)::int
        FROM original_cash_integrity_rows
      ) AS original_physical_records,

      (
        SELECT COALESCE(
          SUM(represented_count), 0
        )::int
        FROM original_cash_integrity_rows
      ) AS original_represented_movements,

      (
        SELECT COUNT(*)::int
        FROM simulated_cash_integrity_rows
      ) AS projected_physical_records,

      (
        SELECT invalid_existing_archive_summaries
        FROM existing_cash_archive_stats
      ) AS invalid_existing_archive_summaries,

      (
        SELECT uncompleted_archive_summaries
        FROM existing_cash_archive_stats
      ) AS uncompleted_archive_summaries,
      (
        SELECT COUNT(*)::int
        FROM cash_drawers
      ) AS total_drawers,

      (
        SELECT COUNT(*)::int
        FROM original_cash_integrity_rows
      ) AS original_movements,

      (
        SELECT COUNT(*)::int
        FROM simulated_cash_integrity_rows
      ) AS simulated_movements,

      (
        SELECT COUNT(*)::int
        FROM retained_cash_integrity_rows
      ) AS retained_original_movements,

      (
        SELECT COUNT(*)::int
        FROM cash_archive_groups
      ) AS archive_summary_movements,

      (
        SELECT COALESCE(
          SUM(represented_count), 0
        )::int
        FROM simulated_cash_integrity_rows
      ) AS represented_original_movements,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE usd_in_mismatch
      ) AS usd_in_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE usd_out_mismatch
      ) AS usd_out_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE lbp_in_mismatch
      ) AS lbp_in_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE lbp_out_mismatch
      ) AS lbp_out_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE usd_balance_mismatch
      ) AS usd_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM drawer_cash_comparison
        WHERE lbp_balance_mismatch
      ) AS lbp_balance_mismatches,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT *
          FROM original_cash_financial_groups

          EXCEPT

          SELECT *
          FROM simulated_cash_financial_groups
        ) missing_groups
      ) AS missing_financial_groups,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT *
          FROM simulated_cash_financial_groups

          EXCEPT

          SELECT *
          FROM original_cash_financial_groups
        ) unexpected_groups
      ) AS unexpected_financial_groups,

      (
        SELECT COUNT(*)::int
        FROM cash_compaction_candidates c
        JOIN protected_drawers pd
          ON pd.id = c.drawer_id
        WHERE NOT c.invalid_candidate
      ) AS protected_drawer_movements,

      (
        SELECT COUNT(*)::int
        FROM original_cash_integrity_rows o
        LEFT JOIN cash_drawers cd
          ON cd.id = o.drawer_id
        WHERE o.currency IS NULL
           OR o.currency NOT IN ('USD', 'LBP')
           OR o.direction IS NULL
           OR o.direction NOT IN ('IN', 'OUT')
           OR o.amount IS NULL
           OR o.amount < 0
           OR o.drawer_id IS NULL
           OR cd.id IS NULL
      ) AS invalid_original_movements,

      (
        SELECT COUNT(*)::int
        FROM cash_compaction_candidates
        WHERE invalid_candidate
      ) AS invalid_candidate_movements
  ),

  stock_sale_references AS MATERIALIZED (
    SELECT sm.id,
      CASE WHEN r.sale_number BETWEEN 1 AND 9223372036854775807
        THEN r.sale_number::bigint ELSE NULL END AS sale_number
    FROM stock_movements sm
    CROSS JOIN LATERAL (
      SELECT SPLIT_PART(sm.reason, '#', 2)::numeric AS sale_number
    ) r
    WHERE sm.created_at < $1::date
      AND sm.reason ~ '^(Sale|Voided Sale|Correction for Sale) #[0-9]+$'
  ),

  candidate_stock_movements AS MATERIALIZED (
    SELECT r.id
    FROM stock_sale_references r
    JOIN sales s ON s.sale_number = r.sale_number
    JOIN candidate_sales cs ON cs.id = s.id
    LEFT JOIN protected_stock_movements psm ON psm.stock_movement_id = r.id
    WHERE psm.stock_movement_id IS NULL
  ),

  existing_stock_archive_rows AS MATERIALIZED (
    SELECT
      a.*,
      r.status AS run_status,
      (
        r.id IS NULL
        OR p.id IS NULL
        OR a.original_record_count <= 0
        OR a.first_movement_id <= 0
        OR a.last_movement_id <= 0
        OR a.first_movement_at IS NULL
        OR a.last_movement_at IS NULL
        OR (a.first_movement_at, a.first_movement_id) >
           (a.last_movement_at, a.last_movement_id)
        OR a.quantity_before IS NULL
        OR a.quantity_change IS NULL
        OR a.quantity_after IS NULL
        OR a.quantity_before < 0
        OR a.quantity_after < 0
        OR a.quantity_before + a.quantity_change <> a.quantity_after
        OR a.last_movement_at >= r.cutoff_at
        OR (
          a.original_record_count = 1
          AND (
            a.first_movement_id <> a.last_movement_id
            OR a.first_movement_at <> a.last_movement_at
          )
        )
        OR (
          a.original_record_count > 1
          AND (a.first_movement_at, a.first_movement_id) =
              (a.last_movement_at, a.last_movement_id)
        )
      ) AS invalid_archive
    FROM archived_stock_movements a
    LEFT JOIN data_cleanup_runs r
      ON r.id = a.cleanup_run_id
    LEFT JOIN products p
      ON p.id = a.product_id
  ),

  completed_stock_archives AS MATERIALIZED (
    SELECT *
    FROM existing_stock_archive_rows
    WHERE run_status = 'completed'
  ),

  existing_stock_archive_stats AS MATERIALIZED (
    SELECT
      COUNT(*) FILTER (
        WHERE run_status = 'completed'
      )::int AS existing_archive_summaries,

      COALESCE(
        SUM(original_record_count) FILTER (
          WHERE run_status = 'completed'
        ), 0
      )::int AS existing_archived_original_movements,

      COUNT(*) FILTER (
        WHERE invalid_archive IS DISTINCT FROM FALSE
      )::int AS invalid_existing_archive_summaries,

      COUNT(*) FILTER (
        WHERE run_status IS DISTINCT FROM 'completed'
      )::int AS uncompleted_archive_summaries

    FROM existing_stock_archive_rows
  ),

  stock_archive_overlap_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM completed_stock_archives a
        JOIN completed_stock_archives b
          ON b.product_id = a.product_id
         AND b.id > a.id
         AND (a.first_movement_at, a.first_movement_id)
             <= (b.last_movement_at, b.last_movement_id)
         AND (b.first_movement_at, b.first_movement_id)
             <= (a.last_movement_at, a.last_movement_id)
      ) AS overlapping_archive_pairs,

      (
        SELECT COUNT(*)::int
        FROM completed_stock_archives a
        JOIN stock_movements sm
          ON sm.product_id = a.product_id
         AND (sm.created_at, sm.id) BETWEEN
             (a.first_movement_at, a.first_movement_id)
             AND
             (a.last_movement_at, a.last_movement_id)
      ) AS overlapping_live_movements
  ),

  classified_stock_movements AS MATERIALIZED (
    SELECT
      sm.id,
      sm.product_id,
      sm.created_at,
      sm.quantity_before,
      sm.quantity_change,
      sm.quantity_after,
      (csm.id IS NOT NULL) AS is_candidate,
      FALSE AS is_existing_archive,
      1::bigint AS represented_count
    FROM stock_movements sm
    LEFT JOIN candidate_stock_movements csm
      ON csm.id = sm.id

    UNION ALL

    SELECT
      a.first_movement_id,
      a.product_id,
      a.first_movement_at,
      a.quantity_before,
      a.quantity_change,
      a.quantity_after,
      FALSE AS is_candidate,
      TRUE AS is_existing_archive,
      a.original_record_count AS represented_count
    FROM completed_stock_archives a
  ),

  stock_runs AS (
    SELECT *, SUM(CASE WHEN is_candidate THEN 0 ELSE 1 END) OVER (
      PARTITION BY product_id ORDER BY created_at, id
      ROWS UNBOUNDED PRECEDING
    ) AS archive_group
    FROM classified_stock_movements
  ),

  stock_archive_groups AS MATERIALIZED (
    SELECT product_id, archive_group, COUNT(*) AS original_count,
      SUM(quantity_change) AS net_change,
      (ARRAY_AGG(id ORDER BY created_at, id))[1] AS first_id,
      MIN(created_at) AS first_created_at,
      (ARRAY_AGG(id ORDER BY created_at DESC, id DESC))[1] AS last_id,
      MAX(created_at) AS last_created_at,
      (ARRAY_AGG(quantity_before ORDER BY created_at, id))[1] AS first_quantity,
      (ARRAY_AGG(quantity_after ORDER BY created_at DESC, id DESC))[1] AS last_quantity,
      COUNT(*) FILTER (WHERE quantity_before IS NULL OR quantity_after IS NULL
        OR quantity_change IS NULL) AS null_quantity_count
    FROM stock_runs
    WHERE is_candidate
    GROUP BY product_id, archive_group
  ),

  stock_compaction_stats AS (
    SELECT COUNT(*)::int AS archive_summary_records,
      COUNT(DISTINCT product_id)::int AS products_requiring_compaction,
      COALESCE(SUM(original_count), 0)::int AS candidate_movements,
      COUNT(*) FILTER (WHERE null_quantity_count > 0 OR
        ABS(first_quantity + net_change - last_quantity) > 0.000001)::int AS inconsistent_archive_groups,
      (SELECT COUNT(*)::int FROM stock_movements) AS original_movements
    FROM stock_archive_groups
  ),

  simulated_stock_chain AS MATERIALIZED (
    SELECT
      id,
      product_id,
      created_at,
      quantity_before,
      quantity_change,
      quantity_after,
      FALSE AS is_summary,
      is_existing_archive,
      represented_count
    FROM classified_stock_movements
    WHERE NOT is_candidate

    UNION ALL

    SELECT
      first_id,
      product_id,
      first_created_at,
      first_quantity,
      net_change,
      last_quantity,
      TRUE AS is_summary,
      FALSE AS is_existing_archive,
      original_count AS represented_count
    FROM stock_archive_groups
  ),

  original_stock_chain_checks AS MATERIALIZED (
    SELECT *, LAG(quantity_after) OVER (PARTITION BY product_id ORDER BY created_at, id) AS previous_after,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at, id) AS position
    FROM classified_stock_movements
  ),
  simulated_stock_chain_checks AS MATERIALIZED (
    SELECT *, LAG(quantity_after) OVER (PARTITION BY product_id ORDER BY created_at, id) AS previous_after,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at, id) AS position,
      ROW_NUMBER() OVER (PARTITION BY product_id ORDER BY created_at DESC, id DESC) AS latest_position
    FROM simulated_stock_chain
  ),
  original_stock_net AS (
    SELECT product_id, SUM(quantity_change) AS net FROM classified_stock_movements GROUP BY product_id
  ),
  simulated_stock_net AS (
    SELECT product_id, SUM(quantity_change) AS net FROM simulated_stock_chain GROUP BY product_id
  ),
  stock_continuity_stats AS MATERIALIZED (
    SELECT
      (SELECT COUNT(*)::int FROM classified_stock_movements) AS original_movements,
      COUNT(*)::int AS simulated_movements,
      COUNT(*) FILTER (WHERE NOT is_summary AND NOT is_existing_archive)::int AS retained_original_movements,
      COUNT(*) FILTER (WHERE is_summary)::int AS archive_summary_movements,

      COUNT(*) FILTER (
        WHERE is_existing_archive
      )::int AS retained_existing_archive_summaries,

      (
        SELECT COALESCE(SUM(represented_count), 0)::int
        FROM classified_stock_movements
      ) AS original_represented_movements,

      COALESCE(
        SUM(represented_count), 0
      )::int AS simulated_represented_movements,

      (
        SELECT existing_archive_summaries
        FROM existing_stock_archive_stats
      ) AS existing_archive_summaries,

      (
        SELECT existing_archived_original_movements
        FROM existing_stock_archive_stats
      ) AS existing_archived_original_movements,

      (
        SELECT invalid_existing_archive_summaries
        FROM existing_stock_archive_stats
      ) AS invalid_existing_archive_summaries,

      (
        SELECT uncompleted_archive_summaries
        FROM existing_stock_archive_stats
      ) AS uncompleted_archive_summaries,

      (
        SELECT overlapping_archive_pairs
        FROM stock_archive_overlap_stats
      ) AS overlapping_archive_pairs,

      (
        SELECT overlapping_live_movements
        FROM stock_archive_overlap_stats
      ) AS overlapping_live_movements,
      (SELECT COUNT(*)::int FROM original_stock_chain_checks WHERE position > 1 AND quantity_before IS DISTINCT FROM previous_after) AS original_continuity_gaps,
      COUNT(*) FILTER (WHERE position > 1 AND quantity_before IS DISTINCT FROM previous_after)::int AS simulated_continuity_gaps,
      COUNT(*) FILTER (WHERE ABS(quantity_before + quantity_change - quantity_after) > 0.000001)::int AS inconsistent_movements,
      COUNT(*) FILTER (WHERE quantity_before IS NULL OR quantity_change IS NULL OR quantity_after IS NULL OR created_at IS NULL)::int AS null_quantity_movements,
      (SELECT COUNT(*)::int FROM products p WHERE NOT EXISTS (SELECT 1 FROM simulated_stock_chain_checks c WHERE c.product_id = p.id)) AS products_without_history,
      (SELECT COUNT(*)::int FROM products p JOIN simulated_stock_chain_checks c ON c.product_id = p.id AND c.latest_position = 1 WHERE p.stock_quantity IS NULL OR c.quantity_after IS NULL OR ABS(p.stock_quantity - c.quantity_after) > 0.000001) AS latest_quantity_mismatches,
      (SELECT COUNT(*)::int FROM original_stock_net o FULL JOIN simulated_stock_net s USING (product_id) WHERE o.product_id IS NULL OR s.product_id IS NULL OR o.net IS DISTINCT FROM s.net) AS net_quantity_mismatches,
      (SELECT COUNT(*)::int FROM original_stock_chain_checks WHERE quantity_before IS NULL OR quantity_change IS NULL OR quantity_after IS NULL OR created_at IS NULL OR ABS(quantity_before + quantity_change - quantity_after) > 0.000001) AS original_inconsistent_movements
    FROM simulated_stock_chain_checks
  ),

  historical_empty_batches AS MATERIALIZED (
    SELECT b.id, b.purchase_item_id
    FROM product_batches b
    WHERE b.created_at < $1::date
      AND b.remaining_quantity = 0
  ),

  protected_standard_sale_batches AS MATERIALIZED (
    SELECT DISTINCT a.batch_id
    FROM sale_batch_allocations a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
    LEFT JOIN candidate_sale_items csi
      ON csi.id = a.sale_item_id
    WHERE csi.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date
  ),

  protected_offer_batches AS MATERIALIZED (
    SELECT a.batch_id
    FROM sale_offer_component_allocations a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
    LEFT JOIN candidate_offer_allocations ca
      ON ca.id = a.id
    WHERE ca.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date

    UNION

    SELECT a.batch_id
    FROM sale_offer_correction_allocations a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
    JOIN sale_offer_component_snapshots ocs
      ON ocs.id = a.component_snapshot_id
    JOIN sale_offer_snapshots os
      ON os.id = ocs.snapshot_id
    JOIN sale_items si
      ON si.id = os.sale_item_id
    JOIN sale_audit_logs sal
      ON sal.id = a.sale_audit_log_id
    LEFT JOIN candidate_sales cs1
      ON cs1.id = si.sale_id
    LEFT JOIN candidate_sales cs2
      ON cs2.id = sal.sale_id
    WHERE cs1.id IS NULL
       OR cs2.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date
  ),

  protected_specialized_batches AS MATERIALIZED (

    SELECT id AS batch_id
    FROM product_batches
    WHERE unit_cost_lbp IS NULL

    UNION

    SELECT batch_id
    FROM sale_batch_allocations
    WHERE unit_cost_lbp IS NULL
       OR unit_cost_lbp < 0

    UNION

    SELECT batch_id
    FROM sale_offer_component_allocations
    WHERE unit_cost_lbp IS NULL
       OR unit_cost_lbp < 0

    UNION

    SELECT batch_id
    FROM sale_offer_correction_allocations
    WHERE unit_cost_lbp IS NULL
       OR unit_cost_lbp < 0

    UNION

    SELECT batch_id
    FROM stock_movement_batch_allocations
    WHERE unit_cost_lbp IS NULL

    UNION

    SELECT batch_id
    FROM stock_movement_batch_additions
    WHERE unit_cost_lbp IS NULL

    UNION
    SELECT batch_id
    FROM product_batch_movements

    UNION

    SELECT batch_id
    FROM supplier_returns

    UNION

    SELECT batch_id
    FROM inventory_reconciliation_allocations

    UNION

    SELECT batch_id
    FROM product_batch_adjustment_history

    UNION

    SELECT related_batch_id AS batch_id
    FROM product_batch_adjustment_history
    WHERE related_batch_id IS NOT NULL

    UNION

    SELECT batch_id
    FROM product_batch_expiry_history

    UNION

    SELECT batch_id
    FROM product_batch_metadata_history

    UNION

    SELECT batch_id
    FROM stock_movement_batch_allocations

    UNION

    SELECT batch_id
    FROM stock_movement_batch_additions
    WHERE created_at IS NULL
       OR created_at >= $1::date
  ),

  related_batch_stock_movements AS MATERIALIZED (
    SELECT DISTINCT a.stock_movement_id
    FROM stock_movement_batch_additions a
    JOIN historical_empty_batches b
      ON b.id = a.batch_id
  ),

  protected_batch_stock_movements AS MATERIALIZED (
    SELECT r.stock_movement_id
    FROM related_batch_stock_movements r
    JOIN stock_movements sm
      ON sm.id = r.stock_movement_id
    WHERE sm.created_at IS NULL
       OR sm.created_at >= $1::date

    UNION

    SELECT stock_movement_id
    FROM product_batch_movements
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM inventory_reconciliation_allocations
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM supplier_returns
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM supplier_return_corrections
    WHERE stock_movement_id IS NOT NULL

    UNION

    SELECT stock_movement_id
    FROM stock_movement_batch_allocations

    UNION

    SELECT a.stock_movement_id
    FROM stock_movement_batch_additions a
    JOIN related_batch_stock_movements r
      ON r.stock_movement_id = a.stock_movement_id
    LEFT JOIN historical_empty_batches b
      ON b.id = a.batch_id
    WHERE b.id IS NULL
       OR a.created_at IS NULL
       OR a.created_at >= $1::date
  ),

  protected_stock_batches AS MATERIALIZED (
    SELECT DISTINCT a.batch_id
    FROM stock_movement_batch_additions a
    JOIN protected_batch_stock_movements p
      ON p.stock_movement_id = a.stock_movement_id
  ),

  classified_empty_batches AS MATERIALIZED (
    SELECT
      b.id,
      b.purchase_item_id,
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM protected_standard_sale_batches p
          WHERE p.batch_id = b.id
        )
        OR EXISTS (
          SELECT 1
          FROM protected_offer_batches p
          WHERE p.batch_id = b.id
        )
        THEN 'retained_sales'

        WHEN EXISTS (
          SELECT 1
          FROM protected_specialized_batches p
          WHERE p.batch_id = b.id
        )
        THEN 'specialized_history'

        WHEN EXISTS (
          SELECT 1
          FROM protected_stock_batches p
          WHERE p.batch_id = b.id
        )
        THEN 'stock_dependencies'

        ELSE 'provisional_candidate'
      END AS cleanup_status
    FROM historical_empty_batches b
  ),

    candidate_batch_records AS MATERIALIZED (
    SELECT id
    FROM classified_empty_batches
    WHERE cleanup_status = 'provisional_candidate'
  ),

    candidate_batch_metadata AS MATERIALIZED (
    SELECT
      b.id AS batch_id,
      b.product_id,
      b.purchase_item_id,
      b.batch_type,
      b.original_quantity,
      b.remaining_quantity,
      b.unit_cost_lbp,
      b.received_at,
      b.created_at,
      b.expiry_date,
      b.alert_date,
      b.created_by,
      b.supplier_name_override,
      b.invoice_number_override,

      COALESCE(
        b.supplier_name_override,
        sp.supplier_name
      ) AS supplier_name,

      COALESCE(
        b.invoice_number_override,
        sp.invoice_number
      ) AS invoice_number,

      spi.id AS verified_purchase_item_id,
      sp.id AS verified_purchase_id

    FROM candidate_batch_records cb

    JOIN product_batches b
      ON b.id = cb.id

    LEFT JOIN supplier_purchase_items spi
      ON spi.id = b.purchase_item_id

    LEFT JOIN supplier_purchases sp
      ON sp.id = spi.purchase_id
  ),

  existing_candidate_batch_metadata AS MATERIALIZED (
    SELECT
      m.batch_id,
      a.product_id,
      a.purchase_item_id,
      a.batch_type,
      a.batch_original_quantity AS original_quantity,
      a.batch_remaining_quantity_at_cleanup AS remaining_quantity,
      a.batch_unit_cost_lbp AS unit_cost_lbp,
      a.batch_received_at AS received_at,
      a.batch_created_at AS created_at,
      a.batch_expiry_date AS expiry_date,
      a.batch_alert_date AS alert_date,
      a.batch_created_by AS created_by,
      a.supplier_name_override,
      a.invoice_number_override,
      a.supplier_name,
      a.invoice_number,
      a.archive_year,
      a.cleanup_run_id,
      a.id AS archive_id,
      false AS is_new_summary

    FROM candidate_batch_metadata m

    JOIN existing_fifo_archive_rows a
      ON a.original_batch_id = m.batch_id

    WHERE a.cleanup_status = 'completed'
      AND NOT a.is_invalid

      AND ROW(
        a.product_id,
        a.purchase_item_id,
        a.batch_type,
        a.batch_original_quantity,
        a.batch_remaining_quantity_at_cleanup,
        a.batch_unit_cost_lbp,
        a.batch_received_at,
        a.batch_created_at,
        a.batch_expiry_date,
        a.batch_alert_date,
        a.batch_created_by,
        a.supplier_name_override,
        a.invoice_number_override,
        a.supplier_name,
        a.invoice_number
      ) IS NOT DISTINCT FROM ROW(
        m.product_id,
        m.purchase_item_id,
        m.batch_type,
        m.original_quantity,
        m.remaining_quantity,
        m.unit_cost_lbp,
        m.received_at,
        m.created_at,
        m.expiry_date,
        m.alert_date,
        m.created_by,
        m.supplier_name_override,
        m.invoice_number_override,
        m.supplier_name,
        m.invoice_number
      )
  ),

  simulated_archived_batch_metadata AS MATERIALIZED (
    SELECT
      m.batch_id,
      m.product_id,
      m.purchase_item_id,
      m.batch_type,
      m.original_quantity,
      m.remaining_quantity,
      m.unit_cost_lbp,
      m.received_at,
      m.created_at,
      m.expiry_date,
      m.alert_date,
      m.created_by,
      m.supplier_name_override,
      m.invoice_number_override,
      m.supplier_name,
      m.invoice_number,
      f.archive_year,
      NULL::bigint AS cleanup_run_id,
      NULL::bigint AS archive_id,
      true AS is_new_summary

    FROM candidate_batch_metadata m

    JOIN fifo_archive_groups f
      ON f.batch_id = m.batch_id

    UNION ALL

    SELECT *
    FROM existing_candidate_batch_metadata
  ),

  deduplicated_archived_batch_metadata AS MATERIALIZED (
    SELECT DISTINCT ON (batch_id)
      batch_id,
      product_id,
      purchase_item_id,
      batch_type,
      original_quantity,
      remaining_quantity,
      unit_cost_lbp,
      received_at,
      created_at,
      expiry_date,
      alert_date,
      created_by,
      supplier_name_override,
      invoice_number_override,
      supplier_name,
      invoice_number

    FROM simulated_archived_batch_metadata

    ORDER BY
      batch_id,
      is_new_summary DESC,
      cleanup_run_id DESC NULLS LAST,
      archive_year DESC,
      archive_id DESC NULLS LAST
  ),

batch_metadata_summary_counts AS MATERIALIZED (
    SELECT
      batch_id,
      COUNT(*)::int AS summary_count

    FROM simulated_archived_batch_metadata

    GROUP BY batch_id
  ),

  full_batch_metadata_comparison AS MATERIALIZED (
    SELECT
      m.batch_id,

      ROW(
        m.product_id,
        m.purchase_item_id,
        m.batch_type,
        m.original_quantity,
        m.remaining_quantity,
        m.unit_cost_lbp,
        m.received_at,
        m.created_at,
        m.expiry_date,
        m.alert_date,
        m.created_by,
        m.supplier_name_override,
        m.invoice_number_override,
        m.supplier_name,
        m.invoice_number
      ) IS DISTINCT FROM ROW(
        a.product_id,
        a.purchase_item_id,
        a.batch_type,
        a.original_quantity,
        a.remaining_quantity,
        a.unit_cost_lbp,
        a.received_at,
        a.created_at,
        a.expiry_date,
        a.alert_date,
        a.created_by,
        a.supplier_name_override,
        a.invoice_number_override,
        a.supplier_name,
        a.invoice_number
      ) AS metadata_mismatch

    FROM candidate_batch_metadata m

    LEFT JOIN deduplicated_archived_batch_metadata a
      ON a.batch_id = m.batch_id
  ),

  batch_metadata_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM existing_candidate_batch_metadata
      ) AS matching_existing_archive_summaries,

      (
        SELECT COUNT(DISTINCT batch_id)::int
        FROM existing_candidate_batch_metadata
      ) AS batches_with_existing_archive_metadata,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_metadata m
        WHERE EXISTS (
          SELECT 1
          FROM existing_candidate_batch_metadata a
          WHERE a.batch_id = m.batch_id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM fifo_archive_groups f
          WHERE f.batch_id = m.batch_id
        )
      ) AS batches_covered_only_by_existing_archives,

      (
        SELECT COUNT(*)::int
        FROM full_batch_metadata_comparison
        WHERE metadata_mismatch
      ) AS full_metadata_mismatches,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records
      ) AS candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_metadata
        WHERE purchase_item_id IS NOT NULL
      ) AS candidate_purchase_batches,

      (
        SELECT COUNT(*)::int
        FROM deduplicated_archived_batch_metadata
      ) AS batches_with_archive_coverage,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        LEFT JOIN deduplicated_archived_batch_metadata a
          ON a.batch_id = cb.id
        WHERE a.batch_id IS NULL
      ) AS batches_without_archive_coverage,

      (
        SELECT COUNT(*)::int
        FROM batch_metadata_summary_counts
        WHERE summary_count > 1
      ) AS batches_with_multiple_summaries,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_metadata
        WHERE product_id IS NULL
           OR batch_type IS NULL
           OR batch_type NOT IN (
             'purchase',
             'opening',
             'adjustment'
           )
           OR original_quantity IS NULL
           OR original_quantity < 0
           OR remaining_quantity IS DISTINCT FROM 0
           OR unit_cost_lbp IS NULL
           OR unit_cost_lbp < 0
           OR received_at IS NULL
           OR created_at IS NULL
           OR created_at >= $1::date
      ) AS invalid_batch_metadata,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_metadata
        WHERE (
          purchase_item_id IS NOT NULL
          AND (
            verified_purchase_item_id IS NULL
            OR verified_purchase_id IS NULL
          )
        )
        OR (
          batch_type = 'purchase'
          AND purchase_item_id IS NULL
        )
      ) AS missing_supplier_references,

      (
        SELECT COUNT(*)::int
        FROM fifo_archive_groups f
        JOIN candidate_batch_metadata m
          ON m.batch_id = f.batch_id
        WHERE f.product_id IS DISTINCT FROM m.product_id
      ) AS product_reference_mismatches,

      (
        SELECT COALESCE(
          SUM(original_quantity), 0
        )::text
        FROM candidate_batch_metadata
      ) AS original_quantity,

      (
        SELECT COALESCE(
          SUM(original_quantity), 0
        )::text
        FROM deduplicated_archived_batch_metadata
      ) AS deduplicated_quantity,

      (
        SELECT COALESCE(
          SUM(original_quantity), 0
        )::text
        FROM simulated_archived_batch_metadata
      ) AS duplicated_quantity,

      (
        (
          SELECT COALESCE(
            SUM(original_quantity), 0
          )
          FROM simulated_archived_batch_metadata
        )
        -
        (
          SELECT COALESCE(
            SUM(original_quantity), 0
          )
          FROM deduplicated_archived_batch_metadata
        )
      )::text AS potential_quantity_overstatement,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_metadata m

        LEFT JOIN deduplicated_archived_batch_metadata a
          ON a.batch_id = m.batch_id

        WHERE a.batch_id IS NULL
           OR a.original_quantity IS DISTINCT FROM
              m.original_quantity
      ) AS quantity_mismatches
  ),

  simulated_product_batches AS MATERIALIZED (
    SELECT b.*
    FROM product_batches b
    WHERE NOT EXISTS (
      SELECT 1
      FROM candidate_batch_records cb
      WHERE cb.id = b.id
    )
  ),

  original_product_inventory AS MATERIALIZED (
    SELECT
      p.id AS product_id,
      p.stock_quantity,

      COALESCE(
        SUM(b.remaining_quantity), 0
      ) AS remaining_quantity,

      COALESCE(
        SUM(
          b.remaining_quantity * b.unit_cost_lbp
        ), 0
      ) AS inventory_value_lbp,

      COUNT(b.id) FILTER (
        WHERE b.remaining_quantity > 0
      ) AS active_batches

    FROM products p
    LEFT JOIN product_batches b
      ON b.product_id = p.id
    GROUP BY p.id, p.stock_quantity
  ),

  simulated_product_inventory AS MATERIALIZED (
    SELECT
      p.id AS product_id,
      p.stock_quantity,

      COALESCE(
        SUM(b.remaining_quantity), 0
      ) AS remaining_quantity,

      COALESCE(
        SUM(
          b.remaining_quantity * b.unit_cost_lbp
        ), 0
      ) AS inventory_value_lbp,

      COUNT(b.id) FILTER (
        WHERE b.remaining_quantity > 0
      ) AS active_batches

    FROM products p
    LEFT JOIN simulated_product_batches b
      ON b.product_id = p.id
    GROUP BY p.id, p.stock_quantity
  ),

  inventory_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM products
      ) AS total_products,

      (
        SELECT COUNT(*)::int
        FROM product_batches
      ) AS original_total_batches,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_batches
      ) AS simulated_total_batches,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records
      ) AS candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM product_batches
        WHERE remaining_quantity > 0
      ) AS original_active_batches,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_batches
        WHERE remaining_quantity > 0
      ) AS simulated_active_batches,

      (
        SELECT COALESCE(
          SUM(remaining_quantity), 0
        )::text
        FROM product_batches
      ) AS original_remaining_quantity,

      (
        SELECT COALESCE(
          SUM(remaining_quantity), 0
        )::text
        FROM simulated_product_batches
      ) AS simulated_remaining_quantity,

      (
        SELECT COALESCE(
          SUM(remaining_quantity * unit_cost_lbp), 0
        )::text
        FROM product_batches
      ) AS original_inventory_value_lbp,

      (
        SELECT COALESCE(
          SUM(remaining_quantity * unit_cost_lbp), 0
        )::text
        FROM simulated_product_batches
      ) AS simulated_inventory_value_lbp,

      (
        SELECT COUNT(*)::int
        FROM original_product_inventory
        WHERE stock_quantity IS NULL
           OR ABS(
             stock_quantity - remaining_quantity
           ) > 0.000001
      ) AS original_inventory_mismatches,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_inventory
        WHERE stock_quantity IS NULL
           OR ABS(
             stock_quantity - remaining_quantity
           ) > 0.000001
      ) AS simulated_inventory_mismatches,

      (
        SELECT COUNT(*)::int
        FROM original_product_inventory o
        FULL OUTER JOIN simulated_product_inventory s
          ON s.product_id = o.product_id
        WHERE o.product_id IS NULL
           OR s.product_id IS NULL
           OR o.remaining_quantity IS DISTINCT FROM
              s.remaining_quantity
      ) AS product_quantity_mismatches,

      (
        SELECT COUNT(*)::int
        FROM original_product_inventory o
        FULL OUTER JOIN simulated_product_inventory s
          ON s.product_id = o.product_id
        WHERE o.product_id IS NULL
           OR s.product_id IS NULL
           OR o.inventory_value_lbp IS DISTINCT FROM
              s.inventory_value_lbp
      ) AS product_valuation_mismatches,

      (
        SELECT COUNT(*)::int
        FROM product_batches b
        LEFT JOIN simulated_product_batches s
          ON s.id = b.id
        WHERE b.remaining_quantity > 0
          AND (
            s.id IS NULL
            OR s.remaining_quantity IS DISTINCT FROM
               b.remaining_quantity
            OR s.unit_cost_lbp IS DISTINCT FROM
               b.unit_cost_lbp
            OR s.product_id IS DISTINCT FROM
               b.product_id
          )
      ) AS active_batch_mismatches,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        JOIN product_batches b
          ON b.id = cb.id
        WHERE b.remaining_quantity IS DISTINCT FROM 0
      ) AS non_empty_candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM product_batches
        WHERE remaining_quantity IS NULL
           OR remaining_quantity < 0
           OR (
             remaining_quantity > 0
             AND (
               unit_cost_lbp IS NULL
               OR unit_cost_lbp < 0
             )
           )
      ) AS invalid_batch_values
  ),

    candidate_supplier_batches AS MATERIALIZED (
    SELECT
      b.id,
      b.purchase_item_id
    FROM product_batches b
    JOIN candidate_batch_records cb
      ON cb.id = b.id
    WHERE b.purchase_item_id IS NOT NULL
  ),

  affected_supplier_purchase_items AS MATERIALIZED (
    SELECT DISTINCT
      purchase_item_id
    FROM candidate_supplier_batches
  ),

  affected_supplier_purchases AS MATERIALIZED (
    SELECT DISTINCT
      spi.purchase_id
    FROM supplier_purchase_items spi
    JOIN affected_supplier_purchase_items a
      ON a.purchase_item_id = spi.id
  ),

  supplier_integrity_stats AS MATERIALIZED (
    SELECT

      (
        SELECT COUNT(*)::int
        FROM supplier_purchases
      ) AS total_supplier_purchases,

      (
        SELECT COUNT(*)::int
        FROM supplier_purchase_items
      ) AS total_supplier_purchase_items,

      (
        SELECT COUNT(*)::int
        FROM supplier_returns
      ) AS total_supplier_returns,

      (
        SELECT COUNT(*)::int
        FROM supplier_return_corrections
      ) AS total_supplier_return_corrections,

      (
        SELECT COUNT(*)::int
        FROM candidate_supplier_batches
      ) AS candidate_purchase_batches,

      (
        SELECT COUNT(*)::int
        FROM affected_supplier_purchase_items
      ) AS affected_purchase_items,

      (
        SELECT COUNT(*)::int
        FROM affected_supplier_purchases
      ) AS affected_supplier_purchases,

      (
        SELECT COUNT(*)::int
        FROM affected_supplier_purchase_items a
        WHERE NOT EXISTS (
          SELECT 1
          FROM simulated_product_batches b
          WHERE b.purchase_item_id = a.purchase_item_id
        )
      ) AS purchase_items_losing_all_batches,

      (
        SELECT COUNT(*)::int
        FROM supplier_purchase_items spi
        LEFT JOIN supplier_purchases sp
          ON sp.id = spi.purchase_id
        WHERE sp.id IS NULL
      ) AS orphan_purchase_items,

      (
        SELECT COUNT(*)::int
        FROM simulated_product_batches b
        LEFT JOIN supplier_purchase_items spi
          ON spi.id = b.purchase_item_id
        WHERE b.purchase_item_id IS NOT NULL
          AND spi.id IS NULL
      ) AS orphan_retained_purchase_batches,

      (
        SELECT COUNT(*)::int
        FROM supplier_returns sr
        JOIN candidate_batch_records cb
          ON cb.id = sr.batch_id
      ) AS affected_supplier_returns,

      (
        SELECT COUNT(*)::int
        FROM supplier_return_corrections src
        JOIN supplier_returns sr
          ON sr.id = src.supplier_return_id
        JOIN candidate_batch_records cb
          ON cb.id = sr.batch_id
      ) AS affected_supplier_return_corrections,

      (
        SELECT COUNT(*)::int
        FROM supplier_purchases
        WHERE invoice_total_original IS NULL
           OR invoice_total_original < 0
           OR invoice_total_lbp IS NULL
           OR invoice_total_lbp < 0
      ) AS invalid_invoice_amounts
  ),

    dependency_integrity_stats AS MATERIALIZED (
    SELECT
      (
        SELECT COUNT(*)::int
        FROM candidate_sales
      ) AS candidate_sales,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records
      ) AS candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM candidate_sales cs
        JOIN sales s ON s.id = cs.id
        WHERE s.payment_status IS DISTINCT FROM 'paid'
           OR s.created_at IS NULL
           OR s.created_at >= $1::date
      ) AS invalid_candidate_sales,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        JOIN product_batches b ON b.id = cb.id
        WHERE b.remaining_quantity IS DISTINCT FROM 0
           OR b.created_at IS NULL
           OR b.created_at >= $1::date
      ) AS invalid_candidate_batches,

      (
        SELECT COUNT(*)::int
        FROM cash_movements cm
        LEFT JOIN candidate_sales cs
          ON cs.id = cm.sale_id
        LEFT JOIN candidate_debt_payment_records dp
          ON dp.id = cm.customer_debt_payment_id
        WHERE (
          cs.id IS NOT NULL
          OR dp.id IS NOT NULL
        )
        AND NOT EXISTS (
          SELECT 1
          FROM cash_compaction_candidates c
          WHERE c.id = cm.id
            AND NOT c.invalid_candidate
        )
      ) AS retained_cash_sale_references,

      (
        SELECT COUNT(*)::int
        FROM expenses e
        JOIN cash_compaction_candidates c
          ON c.id = e.cash_movement_id
        WHERE NOT c.invalid_candidate
      ) AS retained_expense_references,

      (
        SELECT COUNT(*)::int
        FROM product_batch_movements m
        JOIN candidate_sales cs
          ON cs.id = m.sale_id
      ) AS retained_ledger_sale_references,

      (
        SELECT COUNT(*)::int
        FROM product_batch_movements m
        JOIN candidate_batch_records cb
          ON cb.id = m.batch_id
      ) AS retained_ledger_batch_references,

      (
        SELECT COUNT(*)::int
        FROM product_batch_movements m
        JOIN candidate_stock_movements csm
          ON csm.id = m.stock_movement_id
      ) AS retained_ledger_stock_references,

      (
        SELECT COUNT(*)::int
        FROM sale_batch_allocations a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
        LEFT JOIN candidate_fifo_allocations ca
          ON ca.id = a.id
        WHERE ca.id IS NULL
           OR a.created_at IS NULL
           OR a.created_at >= $1::date
      ) AS retained_standard_allocation_references,

      (
        SELECT COUNT(*)::int
        FROM sale_offer_component_allocations a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
        LEFT JOIN candidate_offer_allocations ca
          ON ca.id = a.id
        WHERE ca.id IS NULL
           OR a.created_at IS NULL
           OR a.created_at >= $1::date
      ) AS retained_offer_allocation_references,

      (
        SELECT COUNT(*)::int
        FROM sale_offer_correction_allocations a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
        JOIN sale_offer_component_snapshots ocs
          ON ocs.id = a.component_snapshot_id
        JOIN sale_offer_snapshots os
          ON os.id = ocs.snapshot_id
        JOIN sale_items si
          ON si.id = os.sale_item_id
        JOIN sale_audit_logs sal
          ON sal.id = a.sale_audit_log_id
        LEFT JOIN candidate_sales cs1
          ON cs1.id = si.sale_id
        LEFT JOIN candidate_sales cs2
          ON cs2.id = sal.sale_id
        WHERE cs1.id IS NULL
           OR cs2.id IS NULL
           OR a.created_at IS NULL
           OR a.created_at >= $1::date
      ) AS retained_offer_correction_references,

      (
        SELECT COUNT(*)::int
        FROM candidate_batch_records cb
        JOIN protected_specialized_batches p
          ON p.batch_id = cb.id
      ) AS retained_specialized_batch_references,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT a.stock_movement_id
          FROM stock_movement_batch_additions a
          LEFT JOIN candidate_batch_records cb
            ON cb.id = a.batch_id
          GROUP BY a.stock_movement_id
          HAVING BOOL_OR(cb.id IS NOT NULL)
             AND BOOL_OR(cb.id IS NULL)
        ) conflicts
      ) AS shared_stock_movement_conflicts,

      (
        SELECT COUNT(*)::int
        FROM candidate_stock_movements csm
        JOIN protected_stock_movements psm
          ON psm.stock_movement_id = csm.id
      ) AS protected_stock_movement_conflicts,

      (
        SELECT COUNT(*)::int
        FROM (
          SELECT cl.id
          FROM sale_offer_correction_lines cl
          JOIN sale_items si
            ON si.id = cl.sale_item_id
          JOIN sale_audit_logs sal
            ON sal.id = cl.sale_audit_log_id
          LEFT JOIN candidate_sales cs1
            ON cs1.id = si.sale_id
          LEFT JOIN candidate_sales cs2
            ON cs2.id = sal.sale_id
          WHERE (cs1.id IS NULL) <>
                (cs2.id IS NULL)

          UNION ALL

          SELECT a.id
          FROM sale_offer_correction_allocations a
          JOIN sale_offer_component_snapshots ocs
            ON ocs.id = a.component_snapshot_id
          JOIN sale_offer_snapshots os
            ON os.id = ocs.snapshot_id
          JOIN sale_items si
            ON si.id = os.sale_item_id
          JOIN sale_audit_logs sal
            ON sal.id = a.sale_audit_log_id
          LEFT JOIN candidate_sales cs1
            ON cs1.id = si.sale_id
          LEFT JOIN candidate_sales cs2
            ON cs2.id = sal.sale_id
          WHERE (cs1.id IS NULL) <>
                (cs2.id IS NULL)
        ) conflicts
      ) AS cross_sale_correction_conflicts,

      (
        SELECT COUNT(*)::int
        FROM stock_movement_batch_additions a
        JOIN candidate_batch_records cb
          ON cb.id = a.batch_id
      ) AS batch_addition_records_requiring_removal,

      (
        SELECT ABS(
          original_represented_movements -
          represented_original_movements
        )::int
        FROM cash_integrity_stats
      ) AS cash_representation_mismatches,

      (
        SELECT ABS(
          (SELECT COUNT(*) FROM candidate_stock_movements)
          -
          (
            SELECT COALESCE(SUM(original_count), 0)
            FROM stock_archive_groups
          )
        )::int
      ) AS stock_representation_mismatches
  )
`

/**
 * Experimental modern-aware candidate SQL.
 *
 * Requires verified modern ledger temporary candidates.
 * Default historical cleanup SQL remains unchanged.
 *
 * This builder does not authorize deletion.
 */
export function buildModernAwareCleanupCandidateSql(): string {
  let sql = cleanupCandidateSql

  function replaceExactlyOnce(pattern: RegExp, replacement: string, label: string): void {
    const matches = sql.match(pattern)

    if (!matches || matches.length !== 1) {
      throw new Error(
        'Modern candidate SQL anchor mismatch: ' + label + '; matches=' + (matches?.length ?? 0)
      )
    }

    sql = sql.replace(pattern, replacement)
  }

  // Release offer protection only for verified modern ledger receipts.
  replaceExactlyOnce(
    /(WHERE \(\s+si\.offer_id IS NOT NULL\s+OR os\.id IS NOT NULL\s+\))(\s+UNION)/g,
    `$1
    AND NOT EXISTS (
      SELECT 1
      FROM pg_temp.cleanup_modern_ledger_candidates ml
      WHERE ml.sale_id = si.sale_id
        AND ml.source_type = 'sale_offer_component_allocation'
    )
  $2`,
    'verified offer receipt protection'
  )

  // Release only the general stock protection.
  // Preserve the separate batch stock protection.
  replaceExactlyOnce(
    /(protected_stock_movements AS MATERIALIZED \(\s+SELECT id AS stock_movement_id\s+FROM stock_movements\s+WHERE created_at >= \$1::date\s+UNION\s+)SELECT stock_movement_id\s+FROM product_batch_movements\s+WHERE stock_movement_id IS NOT NULL/g,
    `$1SELECT pbm.stock_movement_id
      FROM product_batch_movements pbm
      WHERE pbm.stock_movement_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          WHERE ml.ledger_id = pbm.id
        )`,
    'general ledger stock protection'
  )

  // Release logical FIFO protection only for selected rows.
  replaceExactlyOnce(
    /WHERE pbm\.source_type = 'sale_batch_allocation'\s+UNION\s+SELECT sale_id\s+FROM payments/g,
    `
    WHERE pbm.source_type = 'sale_batch_allocation'
      AND NOT EXISTS (
        SELECT 1
        FROM pg_temp.cleanup_modern_ledger_candidates ml
        WHERE ml.ledger_id = pbm.id
      )

    UNION

    SELECT sale_id
    FROM payments
    `,
    'logical allocation protection'
  )

  // Release direct receipt protection only for selected rows.
  replaceExactlyOnce(
    /SELECT sale_id\s+FROM product_batch_movements\s+WHERE sale_id IS NOT NULL/g,
    `
    SELECT pbm.sale_id
    FROM product_batch_movements pbm
    WHERE pbm.sale_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM pg_temp.cleanup_modern_ledger_candidates ml
        WHERE ml.ledger_id = pbm.id
      )
    `,
    'direct ledger receipt protection'
  )

  return sql
}

/**
 * Modern-aware candidate SQL with selective ledger assertions.
 *
 * Caller must verify complete candidate reconciliation,
 * materialization integrity and archive insertion before deletion.
 *
 * This builder alone does not authorize deletion.
 */
export function buildReconciledModernCleanupCandidateSql(): string {
  let sql = buildModernAwareCleanupCandidateSql()

  function replaceExactlyOnce(pattern: RegExp, replacement: string, label: string): void {
    const matches = sql.match(pattern)

    if (!matches || matches.length !== 1) {
      throw new Error(
        'Modern dependency anchor mismatch: ' + label + '; matches=' + (matches?.length ?? 0)
      )
    }

    sql = sql.replace(pattern, replacement)
  }
  // FIFO conflict: direct sale ledger references.
  replaceExactlyOnce(
    /(WHERE pbm\.movement_type IN \(\s+'sale',\s+'sale_correction',\s+'voided_sale'\s+\))(\s+\) \+ \(\s+SELECT COUNT\(DISTINCT \(f\.source_type,\s*f\.allocation_id\)\)::int)/g,
    `$1
    AND NOT EXISTS (
      SELECT 1
      FROM pg_temp.cleanup_modern_ledger_candidates ml
      WHERE ml.ledger_id = pbm.id
        AND ml.sale_id = f.sale_id
    )
  $2`,
    'FIFO direct sale ledger conflicts'
  )

  // FIFO conflict: logical allocation references.
  replaceExactlyOnce(
    /(JOIN product_batch_movements pbm\s+ON pbm\.source_id = f\.allocation_id\s+AND pbm\.source_type = f\.source_type)(\s+\) AS ledger_conflicts)/g,
    `$1
    WHERE NOT EXISTS (
      SELECT 1
      FROM pg_temp.cleanup_modern_ledger_candidates ml
      WHERE ml.ledger_id = pbm.id
        AND ml.allocation_id = f.allocation_id
        AND ml.source_type = f.source_type
        AND ml.sale_id = f.sale_id
    )
  $2`,
    'FIFO logical allocation ledger conflicts'
  )

  // Direct receipt dependency.
  replaceExactlyOnce(
    /(FROM product_batch_movements m\s+JOIN candidate_sales cs\s+ON cs\.id = m\.sale_id)(\s+\) AS retained_ledger_sale_references)/g,
    `$1
        WHERE NOT EXISTS (
          SELECT 1
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          WHERE ml.ledger_id = m.id
            AND ml.sale_id = cs.id
        )
      $2`,
    'retained ledger sale references'
  )

  // Stock movement dependency.
  replaceExactlyOnce(
    /(FROM product_batch_movements m\s+JOIN candidate_stock_movements csm\s+ON csm\.id = m\.stock_movement_id)(\s+\) AS retained_ledger_stock_references)/g,
    `$1
        WHERE NOT EXISTS (
          SELECT 1
          FROM pg_temp.cleanup_modern_ledger_candidates ml
          WHERE ml.ledger_id = m.id
            AND ml.stock_movement_id = csm.id
        )
      $2`,
    'retained ledger stock references'
  )

  return sql
}

export function buildClassifiedCleanupCandidateSql(includeModernLedger = false): string {
  const source = includeModernLedger
    ? buildReconciledModernCleanupCandidateSql()
    : cleanupCandidateSql

  const classification = includeModernLedger
    ? `CASE
        WHEN EXISTS (
          SELECT 1
          FROM pg_temp.cleanup_modern_ledger_candidates ml
         WHERE ml.allocation_id = f.allocation_id
  AND ml.source_type = f.source_type
  AND ml.sale_id = f.sale_id
  AND ml.batch_id = f.batch_id
        )
        THEN 'modern_ledger'
        ELSE 'legacy_fifo'
      END`
    : `'legacy_fifo'::text`

  const groupAnchor = /  fifo_archive_groups AS MATERIALIZED \([\s\S]*?\n  \),/g

  const matches = source.match(groupAnchor)

  if (!matches || matches.length !== 1) {
    throw new Error('FIFO classification grouping anchor mismatch.')
  }

  return source.replace(
    groupAnchor,
    () => `
  fifo_classified_archive_candidates AS MATERIALIZED (
    SELECT
      f.*,
      ${classification} AS history_representation
    FROM fifo_archive_candidates f
  ),

  fifo_archive_groups AS MATERIALIZED (
    SELECT
      batch_id,
      product_id,
archive_year,
source_kind,
remaining_quantity,
      COUNT(*)::bigint AS original_record_count,
      SUM(quantity) AS quantity_removed,
      SUM(total_cost_lbp) AS removed_cost_lbp,
      MIN(created_at) AS first_movement_at,
      MAX(created_at) AS last_movement_at,
      history_representation
    FROM fifo_classified_archive_candidates
    GROUP BY
      batch_id,
      product_id,
      archive_year,
      source_kind,
      remaining_quantity,
      history_representation
  ),`
  )
}
