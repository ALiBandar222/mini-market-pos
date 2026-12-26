/**
 * Shared financial eligibility rules for fully settled credit receipts.
 *
 * This query only identifies financially eligible receipts.
 * All existing inventory and dependency checks must still pass.
 */
export const settledCreditEligibilitySql = `
WITH cutoff AS (
  SELECT $1::date::timestamp
    AT TIME ZONE 'Asia/Beirut' AS cutoff_at
),

payment_cash_matches AS MATERIALIZED (

  -- Modern cash movements with direct payment links.
  SELECT
    cm.id AS movement_id,
    dp.id AS payment_id,
    dp.sale_id

  FROM customer_debt_payments dp

  JOIN cash_movements cm
    ON cm.customer_debt_payment_id = dp.id

  UNION ALL

  -- Legacy cash movements without direct payment links.
  SELECT
    cm.id AS movement_id,
    dp.id AS payment_id,
    dp.sale_id

  FROM customer_debt_payments dp

  JOIN sales s
    ON s.id = dp.sale_id

  JOIN cash_movements cm
    ON cm.sale_id = dp.sale_id
   AND cm.drawer_id = dp.drawer_id
   AND cm.user_id = dp.user_id
   AND cm.created_at = dp.created_at

  WHERE cm.customer_debt_payment_id IS NULL
    AND cm.movement_type = 'sale_payment'
    AND cm.direction = 'IN'
    AND cm.amount > 0

    AND (
      (cm.currency = 'USD' AND cm.amount = dp.amount_usd)
      OR
      (cm.currency = 'LBP' AND cm.amount = dp.amount_lbp)
    )

    AND (
      (
        dp.payment_type = 'repayment'
        AND cm.reason =
          'Customer debt repayment for Sale #' || s.sale_number
      )
      OR
      (
        dp.payment_type = 'initial'
        AND cm.reason =
          cm.currency || ' payment for Sale #' || s.sale_number
      )
    )

    -- Corrected legacy payments require explicit links.
    AND NOT EXISTS (
      SELECT 1
      FROM customer_debt_payment_audit a
      WHERE a.customer_debt_payment_id = dp.id
    )
),

unique_cash_matches AS MATERIALIZED (
  SELECT m.*
  FROM payment_cash_matches m

  JOIN (
    SELECT movement_id
    FROM payment_cash_matches
    GROUP BY movement_id
    HAVING COUNT(*) = 1
  ) verified
    ON verified.movement_id = m.movement_id
)

SELECT s.id
FROM sales s
JOIN cash_drawers cd ON cd.id = s.drawer_id
CROSS JOIN cutoff c

WHERE s.payment_status = 'paid'
  AND s.customer_id IS NOT NULL
  AND s.total_lbp > 0
  AND s.created_at < c.cutoff_at

  AND cd.status = 'closed'
  AND cd.closed_at < c.cutoff_at

  -- The receipt must be fully settled.
  AND s.total_lbp = (
    SELECT SUM(dp.total_lbp_equivalent)
    FROM customer_debt_payments dp
    WHERE dp.sale_id = s.id
  )

  -- Mixed ordinary and credit payment histories
  -- remain protected.
  AND NOT EXISTS (
    SELECT 1
    FROM payments p
    WHERE p.sale_id = s.id
  )

  -- Receipt corrections are handled separately.
  AND NOT EXISTS (
    SELECT 1
    FROM sale_audit_logs sal
    WHERE sal.sale_id = s.id
  )

  -- Verify every debt payment.
  AND NOT EXISTS (
    SELECT 1
    FROM customer_debt_payments dp
    LEFT JOIN cash_drawers pd
      ON pd.id = dp.drawer_id

    CROSS JOIN LATERAL (
      SELECT
        COUNT(*) AS movement_count,

        COALESCE(
          SUM(cm.amount) FILTER (
            WHERE cm.currency = 'USD'
          ), 0
        ) AS usd_total,

        COALESCE(
          SUM(cm.amount) FILTER (
            WHERE cm.currency = 'LBP'
          ), 0
        ) AS lbp_total

      FROM unique_cash_matches m
JOIN cash_movements cm
  ON cm.id = m.movement_id
WHERE m.payment_id = dp.id
    ) movements

    WHERE dp.sale_id = s.id
      AND (
        dp.customer_id IS DISTINCT FROM s.customer_id
        OR dp.created_at >= c.cutoff_at
        OR dp.created_at < s.created_at

        OR dp.payment_type NOT IN ('initial', 'repayment')

        OR pd.status IS DISTINCT FROM 'closed'
        OR pd.closed_at IS NULL
        OR pd.closed_at >= c.cutoff_at

        OR dp.total_lbp_equivalent <> ROUND(
          dp.amount_lbp +
          dp.amount_usd * dp.exchange_rate_lbp_per_usd,
          2
        )

        OR movements.usd_total <> dp.amount_usd
        OR movements.lbp_total <> dp.amount_lbp

        OR movements.movement_count <>
          (
            CASE WHEN dp.amount_usd > 0 THEN 1 ELSE 0 END
            +
            CASE WHEN dp.amount_lbp > 0 THEN 1 ELSE 0 END
          )

        OR EXISTS (
  SELECT 1
  FROM unique_cash_matches m
  JOIN cash_movements cm
    ON cm.id = m.movement_id
  WHERE m.payment_id = dp.id
    AND (
              cm.sale_id IS DISTINCT FROM dp.sale_id
              OR cm.drawer_id IS DISTINCT FROM dp.drawer_id
              OR cm.movement_type IS DISTINCT FROM 'sale_payment'
              OR cm.direction IS DISTINCT FROM 'IN'
              OR cm.currency NOT IN ('USD', 'LBP')
              OR cm.amount <= 0
              OR cm.created_at >= c.cutoff_at
              OR EXISTS (
                SELECT 1
                FROM expenses e
                WHERE e.cash_movement_id = cm.id
              )
            )
        )

        OR EXISTS (
          SELECT 1
          FROM customer_debt_payment_audit a
          WHERE a.customer_debt_payment_id = dp.id
            AND a.created_at >= c.cutoff_at
        )
      )
  )

  -- No unexplained cash movements may belong
  -- to the receipt.
  AND NOT EXISTS (
    SELECT 1
    FROM cash_movements cm
    WHERE cm.sale_id = s.id
      AND NOT EXISTS (
  SELECT 1
  FROM unique_cash_matches m
  WHERE m.movement_id = cm.id
    AND m.sale_id = s.id
)
  )
`
/**
 * Shared cash classification for cleanup archives
 * and financial integrity verification.
 *
 * The SQL expects cash_movements to use the alias cm.
 */
export const cleanupCashFinancialCategorySql = `
CASE
  WHEN cm.reason LIKE 'Void reversal for Sale #%'
    THEN 'void_reversal'

  WHEN cm.reason LIKE 'Correction settlement for Sale #%'
    THEN 'correction_settlement'

  WHEN EXISTS (
    SELECT 1
    FROM customer_debt_payments dp
    WHERE dp.id = cm.customer_debt_payment_id
      AND dp.payment_type = 'repayment'
  )
    THEN 'customer_debt_repayment'

  WHEN cm.reason LIKE 'Customer debt repayment for Sale #%'
    THEN 'customer_debt_repayment'

  ELSE 'other'
END
`
