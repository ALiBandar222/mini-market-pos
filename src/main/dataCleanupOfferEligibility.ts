/**
 * Commercial and FIFO eligibility checks for paid offer receipts.
 *
 * This query does not authorize deletion.
 * Modern ledger and financial checks must also pass.
 */
export const offerReceiptEligibilitySql = `
WITH cutoff AS (
  SELECT $1::date::timestamp
    AT TIME ZONE 'Asia/Beirut' AS cutoff_at
)

SELECT s.id
FROM sales s
JOIN cash_drawers cd ON cd.id = s.drawer_id
CROSS JOIN cutoff c

WHERE s.payment_status = 'paid'
  AND s.created_at < c.cutoff_at
  AND cd.status = 'closed'
  AND cd.closed_at < c.cutoff_at

  -- The receipt must contain an offer.
  AND EXISTS (
    SELECT 1
    FROM sale_items si
    WHERE si.sale_id = s.id
      AND si.offer_id IS NOT NULL
  )

  -- Verify the commercial receipt total.
  AND s.total_lbp = (
    SELECT SUM(si.subtotal_lbp) - s.discount_lbp
    FROM sale_items si
    WHERE si.sale_id = s.id
  )

  -- Corrected receipts will be supported separately.
  AND NOT EXISTS (
    SELECT 1
    FROM sale_audit_logs sal
    WHERE sal.sale_id = s.id
  )

  -- Verify every offer line and its saved snapshot.
  AND NOT EXISTS (
    SELECT 1
    FROM sale_items si
    LEFT JOIN sale_offer_snapshots os
      ON os.sale_item_id = si.id

    WHERE si.sale_id = s.id
      AND (si.offer_id IS NOT NULL OR os.id IS NOT NULL)
      AND (
        os.id IS NULL
        OR si.offer_id IS NULL
        OR si.product_id IS NOT NULL
        OR os.offer_id IS DISTINCT FROM si.offer_id
        OR os.offer_quantity IS DISTINCT FROM si.quantity
        OR os.selling_price_lbp IS DISTINCT FROM si.unit_price_lbp
        OR os.subtotal_lbp IS DISTINCT FROM si.subtotal_lbp
        OR os.subtotal_lbp <> ROUND(
          os.offer_quantity * os.selling_price_lbp, 2
        )
        OR os.created_at >= c.cutoff_at

        -- Offer lines must not have ordinary FIFO allocations.
        OR EXISTS (
          SELECT 1
          FROM sale_batch_allocations a
          WHERE a.sale_item_id = si.id
        )

        OR EXISTS (
          SELECT 1
          FROM sale_offer_correction_lines cl
          WHERE cl.sale_item_id = si.id
        )

        -- Every offer must contain saved components.
        OR NOT EXISTS (
          SELECT 1
          FROM sale_offer_component_snapshots ocs
          WHERE ocs.snapshot_id = os.id
        )

        -- Verify every component and its FIFO allocations.
        OR EXISTS (
          SELECT 1
          FROM sale_offer_component_snapshots ocs
          WHERE ocs.snapshot_id = os.id
            AND (
              ocs.created_at >= c.cutoff_at

              OR ocs.total_quantity <>
                ocs.quantity_per_offer * os.offer_quantity

              OR ocs.total_quantity IS DISTINCT FROM (
                SELECT SUM(a.quantity)
                FROM sale_offer_component_allocations a
                WHERE a.component_snapshot_id = ocs.id
              )

              OR EXISTS (
                SELECT 1
                FROM sale_offer_component_allocations a
                LEFT JOIN product_batches b
                  ON b.id = a.batch_id

                WHERE a.component_snapshot_id = ocs.id
                  AND (
                    b.id IS NULL
                    OR b.product_id IS DISTINCT FROM ocs.product_id
                    OR a.quantity <= 0
                    OR a.unit_cost_lbp IS NULL
                    OR a.unit_cost_lbp < 0
                    OR a.created_at >= c.cutoff_at
                  )
              )

              OR EXISTS (
                SELECT 1
                FROM sale_offer_correction_allocations ca
                WHERE ca.component_snapshot_id = ocs.id
              )
            )
        )

        -- Verify the original FIFO cost per offer.
        OR os.expected_purchase_cost_lbp IS NULL
        OR si.unit_cost_lbp IS DISTINCT FROM
          os.expected_purchase_cost_lbp

        OR os.expected_purchase_cost_lbp IS DISTINCT FROM (
          SELECT ROUND(
            SUM(a.quantity * a.unit_cost_lbp)
              / NULLIF(os.offer_quantity, 0),
            2
          )
          FROM sale_offer_component_snapshots ocs
          JOIN sale_offer_component_allocations a
            ON a.component_snapshot_id = ocs.id
          WHERE ocs.snapshot_id = os.id
        )
      )
  )
`
