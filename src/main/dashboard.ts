import { pool } from './database'

export interface DashboardData {
  todaySalesUsd: number
  todaySalesLbp: number
  todayTransactions: number
  totalProducts: number
  lowStockProducts: number

  inventory: {
    totalProducts: number
    lowStock: number
    outOfStock: number
  }

  recentSales: {
    saleNumber: string
    cashierName: string
    totalLbp: number
    createdAt: string
    paymentStatus: string
  }[]
}

export async function getDashboardData(): Promise<DashboardData> {
  const statsResult = await pool.query(`
    SELECT
      COALESCE((
        SELECT SUM(s.total_lbp / NULLIF(s.exchange_rate, 0))
        FROM sales s
        WHERE s.payment_status IN ('paid', 'partially_paid', 'unpaid')
          AND s.created_at >= CURRENT_DATE
          AND s.created_at < CURRENT_DATE + INTERVAL '1 day'
      ), 0) AS today_sales_usd,

      COALESCE((
        SELECT SUM(s.total_lbp)
        FROM sales s
        WHERE s.payment_status IN ('paid', 'partially_paid', 'unpaid')
          AND s.created_at >= CURRENT_DATE
          AND s.created_at < CURRENT_DATE + INTERVAL '1 day'
      ), 0) AS today_sales_lbp,


      (
        SELECT COUNT(*)
        FROM sales s
        WHERE s.payment_status IN ('paid', 'partially_paid', 'unpaid')
          AND s.created_at >= CURRENT_DATE
          AND s.created_at < CURRENT_DATE + INTERVAL '1 day'
      ) AS today_transactions,

      (
        SELECT COUNT(*)
        FROM products p
        WHERE p.is_active = TRUE
      ) AS total_products,

      (
        SELECT COUNT(*)
        FROM products p
        WHERE p.is_active = TRUE
          AND p.stock_quantity <= p.minimum_stock
      ) AS low_stock_products,

      (
        SELECT COUNT(*)
        FROM products p
        WHERE p.is_active = TRUE
          AND p.stock_quantity = 0
      ) AS out_of_stock
  `)

  const recentSalesResult = await pool.query(`
    SELECT
      s.sale_number,
      u.full_name AS cashier_name,
      s.total_lbp,
      s.created_at,
      s.payment_status
    FROM sales s
    JOIN users u ON u.id = s.cashier_id
    ORDER BY s.created_at DESC
    LIMIT 5
  `)

  const stats = statsResult.rows[0]

  return {
    todaySalesUsd: Number(stats.today_sales_usd),
    todaySalesLbp: Number(stats.today_sales_lbp),
    todayTransactions: Number(stats.today_transactions),
    totalProducts: Number(stats.total_products),
    lowStockProducts: Number(stats.low_stock_products),

    inventory: {
      totalProducts: Number(stats.total_products),
      lowStock: Number(stats.low_stock_products),
      outOfStock: Number(stats.out_of_stock)
    },

    recentSales: recentSalesResult.rows.map((row) => ({
      saleNumber: String(row.sale_number),
      cashierName: row.cashier_name,
      totalLbp: Number(row.total_lbp),
      createdAt: row.created_at,
      paymentStatus: row.payment_status
    }))
  }
}
