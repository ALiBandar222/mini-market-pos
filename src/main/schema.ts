import { pool } from './database'

export async function initializeDatabase(): Promise<void> {
  // 1. Create Users table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      full_name VARCHAR(150) NOT NULL,
      username VARCHAR(50) NOT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(20) NOT NULL
        CHECK (role IN ('admin', 'cashier')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS
      users_username_unique
    ON users (LOWER(username));
  `)

  console.log('Users table initialized successfully.')

  // 2. Create Categories table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS categories (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name VARCHAR(100) NOT NULL UNIQUE,
      description TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)

  console.log('Categories table initialized successfully.')

  // 3. Product internal code sequence
  await pool.query(`
    CREATE SEQUENCE IF NOT EXISTS product_code_seq
    START WITH 1;
  `)

  // 4. Products table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      internal_code VARCHAR(30) NOT NULL UNIQUE
        DEFAULT (
          'P' || LPAD(nextval('product_code_seq')::TEXT, 6, '0')
        ),

      barcode VARCHAR(100) UNIQUE,
      name VARCHAR(150) NOT NULL,

      category_id BIGINT NOT NULL
        REFERENCES categories(id) ON DELETE RESTRICT,

      purchase_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (purchase_price_lbp >= 0),

      selling_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (selling_price_lbp >= 0),

      unit_type VARCHAR(20) NOT NULL
        CHECK (unit_type IN ('piece', 'kg')),

      stock_quantity NUMERIC(14, 3) NOT NULL DEFAULT 0
        CHECK (stock_quantity >= 0),

      minimum_stock NUMERIC(14, 3) NOT NULL DEFAULT 0
        CHECK (minimum_stock >= 0),

      is_active BOOLEAN NOT NULL DEFAULT TRUE,

      show_in_quick_products BOOLEAN NOT NULL DEFAULT FALSE,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS products_category_idx
      ON products(category_id);

    CREATE INDEX IF NOT EXISTS products_name_idx
      ON products(name);
  `)

  // Add Quick Products support to existing databases.
  await pool.query(`
  ALTER TABLE products
  ADD COLUMN IF NOT EXISTS show_in_quick_products
  BOOLEAN NOT NULL DEFAULT FALSE;
`)

  console.log('Products table initialized successfully.')

  // 5. Store settings
  await pool.query(`
    CREATE TABLE IF NOT EXISTS store_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),

      exchange_rate_lbp_per_usd NUMERIC(14, 2)
        CHECK (exchange_rate_lbp_per_usd > 0),

      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO store_settings (id, exchange_rate_lbp_per_usd)
    VALUES (1, NULL)
    ON CONFLICT (id) DO NOTHING;
  `)

  console.log('Store settings table initialized successfully.')

  // 6. Stock movement history
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_movements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      user_id BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      movement_type VARCHAR(20) NOT NULL
        CHECK (
          movement_type IN (
            'opening',
            'addition',
            'removal',
            'adjustment',
            'sale'
          )
        ),

      quantity_change NUMERIC(14, 3) NOT NULL
        CHECK (quantity_change <> 0),

      quantity_before NUMERIC(14, 3) NOT NULL,
      quantity_after NUMERIC(14, 3) NOT NULL,

      reason TEXT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS stock_movements_product_idx
      ON stock_movements(product_id);

    CREATE INDEX IF NOT EXISTS stock_movements_date_idx
      ON stock_movements(created_at);
  `)

  console.log('Stock movements table initialized successfully.')

  // 7. Sales table
  await pool.query(`
  CREATE TABLE IF NOT EXISTS sales (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    sale_number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,

    cashier_id BIGINT NOT NULL
      REFERENCES users(id) ON DELETE RESTRICT,

    total_lbp NUMERIC(14, 2) NOT NULL
      CHECK (total_lbp >= 0),

    exchange_rate NUMERIC(14, 2) NOT NULL
      CHECK (exchange_rate > 0),

    payment_status VARCHAR(20) NOT NULL DEFAULT 'paid'
      CHECK (payment_status IN ('paid', 'refunded', 'voided')),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  -- Save discount amount and optional reason
  ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS discount_lbp NUMERIC(14, 2)
    NOT NULL DEFAULT 0
    CHECK (discount_lbp >= 0);

  ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS discount_note VARCHAR(250);

  CREATE INDEX IF NOT EXISTS sales_cashier_idx
    ON sales(cashier_id);

  CREATE INDEX IF NOT EXISTS sales_date_idx
    ON sales(created_at);
`)

  console.log('Sales table initialized successfully.')

  // 8. Sale items table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sale_items (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_id BIGINT NOT NULL
        REFERENCES sales(id) ON DELETE RESTRICT,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      product_name VARCHAR(150) NOT NULL,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity > 0),

      unit_type VARCHAR(20) NOT NULL
        CHECK (unit_type IN ('piece', 'kg')),

      unit_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (unit_price_lbp >= 0),

      subtotal_lbp NUMERIC(14, 2) NOT NULL
        CHECK (subtotal_lbp >= 0)
    );

    CREATE INDEX IF NOT EXISTS sale_items_sale_idx
      ON sale_items(sale_id);
  `)

  console.log('Sale items table initialized successfully.')

  // 9. Payments table
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_id BIGINT NOT NULL
        REFERENCES sales(id) ON DELETE RESTRICT,

      payment_method VARCHAR(20) NOT NULL
        CHECK (
          payment_method IN ('USD', 'LBP', 'MIXED')
        ),

      amount_usd NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (amount_usd >= 0),

      amount_lbp NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (amount_lbp >= 0),

      change_usd NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (change_usd >= 0),

      change_lbp NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (change_lbp >= 0),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS payments_sale_idx
      ON payments(sale_id);
  `)

  console.log('Payments table initialized successfully.')

  // 10. Shared cash drawers
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cash_drawers (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      name VARCHAR(100) NOT NULL DEFAULT 'Main Cash Drawer',

      status VARCHAR(20) NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'closed')),

      opening_usd NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (opening_usd >= 0),

      opening_lbp NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (opening_lbp >= 0),

      opened_by BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      closing_usd NUMERIC(14, 2),
      closing_lbp NUMERIC(14, 2),

      closed_by BIGINT
        REFERENCES users(id) ON DELETE RESTRICT,

      closed_at TIMESTAMPTZ,

      notes TEXT,

      CHECK (
        (status = 'open' AND closed_at IS NULL)
        OR
        (status = 'closed' AND closed_at IS NOT NULL)
      )
    );

    CREATE UNIQUE INDEX IF NOT EXISTS
      one_open_cash_drawer
    ON cash_drawers(status)
    WHERE status = 'open';
  `)

  console.log('Cash drawers table initialized successfully.')

  // 11. Cash movement history
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cash_movements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      drawer_id BIGINT NOT NULL
        REFERENCES cash_drawers(id) ON DELETE RESTRICT,

      user_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      sale_id BIGINT
        REFERENCES sales(id) ON DELETE RESTRICT,

      movement_type VARCHAR(30) NOT NULL
        CHECK (
          movement_type IN (
            'sale_payment',
            'change_returned',
            'cash_in',
            'cash_out'
          )
        ),

      currency VARCHAR(3) NOT NULL
        CHECK (currency IN ('USD', 'LBP')),

      direction VARCHAR(3) NOT NULL
        CHECK (direction IN ('IN', 'OUT')),

      amount NUMERIC(14, 2) NOT NULL
        CHECK (amount > 0),

      reason TEXT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS cash_movements_drawer_idx
      ON cash_movements(drawer_id);

    CREATE INDEX IF NOT EXISTS cash_movements_user_idx
      ON cash_movements(user_id);

    CREATE INDEX IF NOT EXISTS cash_movements_sale_idx
      ON cash_movements(sale_id);

    CREATE INDEX IF NOT EXISTS cash_movements_date_idx
      ON cash_movements(created_at);
  `)

  console.log('Cash movements table initialized successfully.')

  // 12. Link sales to cash drawer sessions
  await pool.query(`
  ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS drawer_id BIGINT
    REFERENCES cash_drawers(id) ON DELETE RESTRICT;

  CREATE INDEX IF NOT EXISTS sales_drawer_idx
    ON sales(drawer_id);
`)

  console.log('Sales and cash drawer relationship initialized successfully.')

  // 13. Receipt correction and void audit history
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sale_audit_logs (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_id BIGINT NOT NULL
        REFERENCES sales(id) ON DELETE RESTRICT,

      admin_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      action_type VARCHAR(20) NOT NULL
        CHECK (action_type IN ('correction', 'void')),

      reason TEXT NOT NULL,

      old_data JSONB NOT NULL,
      new_data JSONB,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS sale_audit_sale_idx
      ON sale_audit_logs(sale_id);

    CREATE INDEX IF NOT EXISTS sale_audit_admin_idx
      ON sale_audit_logs(admin_id);

    CREATE INDEX IF NOT EXISTS sale_audit_date_idx
      ON sale_audit_logs(created_at);
  `)

  console.log('Receipt audit history initialized successfully.')

  // Preserve historical purchase cost for every sale item.
  await pool.query(`
  ALTER TABLE sale_items
  ADD COLUMN IF NOT EXISTS unit_cost_lbp NUMERIC(14, 2)
  CHECK (
    unit_cost_lbp IS NULL OR unit_cost_lbp >= 0
  );
`)

  // 14. Expenses management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS expenses (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      description VARCHAR(200) NOT NULL,

      category VARCHAR(50) NOT NULL,

      amount NUMERIC(14, 2) NOT NULL
        CHECK (amount > 0),

      currency VARCHAR(3) NOT NULL
        CHECK (currency IN ('USD', 'LBP')),

      payment_source VARCHAR(20) NOT NULL
        CHECK (payment_source IN ('drawer', 'external')),

      expense_date DATE NOT NULL DEFAULT CURRENT_DATE,

      notes TEXT,

      drawer_id BIGINT
        REFERENCES cash_drawers(id) ON DELETE RESTRICT,

      cash_movement_id BIGINT
        REFERENCES cash_movements(id) ON DELETE RESTRICT,

      created_by BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS exchange_rate_lbp_per_usd
      NUMERIC(14, 4)
      CHECK (
      exchange_rate_lbp_per_usd IS NULL
      OR exchange_rate_lbp_per_usd > 0
   );

    CREATE INDEX IF NOT EXISTS expenses_date_idx
      ON expenses(expense_date);

    CREATE INDEX IF NOT EXISTS expenses_category_idx
      ON expenses(category);

    CREATE INDEX IF NOT EXISTS expenses_created_by_idx
      ON expenses(created_by);
  `)

  console.log('Expenses table initialized successfully.')

  // 15. Expense editing and audit history
  await pool.query(`
    ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS is_voided BOOLEAN
      NOT NULL DEFAULT FALSE;

    ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ;

    ALTER TABLE expenses
    ADD COLUMN IF NOT EXISTS voided_by BIGINT
      REFERENCES users(id) ON DELETE RESTRICT;

    CREATE TABLE IF NOT EXISTS expense_audit_logs (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      expense_id BIGINT NOT NULL
        REFERENCES expenses(id) ON DELETE RESTRICT,

      admin_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      action_type VARCHAR(20) NOT NULL
        CHECK (
          action_type IN ('created', 'updated', 'voided')
        ),

      reason TEXT,

      old_data JSONB,
      new_data JSONB,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS expense_audit_expense_idx
      ON expense_audit_logs(expense_id);

    CREATE INDEX IF NOT EXISTS expense_audit_admin_idx
      ON expense_audit_logs(admin_id);

    CREATE INDEX IF NOT EXISTS expense_audit_date_idx
      ON expense_audit_logs(created_at);
  `)

  console.log('Expense audit history initialized successfully.')

  // 16. Preserve exchange rate for each drawer session
  await pool.query(`
  ALTER TABLE cash_drawers
  ADD COLUMN IF NOT EXISTS exchange_rate_lbp_per_usd
    NUMERIC(14, 4)
    CHECK (
      exchange_rate_lbp_per_usd IS NULL
      OR exchange_rate_lbp_per_usd > 0
    );
`)

  console.log('Cash drawer exchange-rate history initialized successfully.')

  // 17. Cashier open receipts
  await pool.query(`
  CREATE TABLE IF NOT EXISTS open_receipts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    cashier_id BIGINT NOT NULL
      REFERENCES users(id) ON DELETE RESTRICT,

    receipt_name VARCHAR(150),

    items JSONB NOT NULL DEFAULT '[]'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT open_receipts_items_array
      CHECK (jsonb_typeof(items) = 'array')
  );

  ALTER TABLE open_receipts
  ADD COLUMN IF NOT EXISTS discount_lbp NUMERIC(14, 2)
  NOT NULL DEFAULT 0
  CHECK (discount_lbp >= 0);

  ALTER TABLE open_receipts
  ADD COLUMN IF NOT EXISTS discount_note VARCHAR(250);

  CREATE INDEX IF NOT EXISTS open_receipts_cashier_idx
    ON open_receipts(cashier_id, updated_at DESC);
`)

  console.log('Open receipts table initialized successfully.')

  // 18. Customer credit and debt management
  await pool.query(`
    CREATE TABLE IF NOT EXISTS customers (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      full_name VARCHAR(150) NOT NULL
        CHECK (LENGTH(TRIM(full_name)) > 0),

      phone VARCHAR(40),

      notes TEXT,

      is_active BOOLEAN NOT NULL DEFAULT TRUE,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS customers_name_idx
      ON customers(LOWER(full_name));

    CREATE INDEX IF NOT EXISTS customers_phone_idx
      ON customers(phone);


-- Prevent new duplicate phone numbers while preserving
-- any legacy duplicate records already in the database.
CREATE OR REPLACE FUNCTION enforce_unique_customer_phone()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone THEN
    RETURN NEW;
  END IF;

  IF NEW.phone IS NULL OR BTRIM(NEW.phone) = '' THEN
    NEW.phone := NULL;
    RETURN NEW;
  END IF;

  IF NEW.phone !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Phone number must contain digits only.'
      USING ERRCODE = '23514';
  END IF;

  -- Serialize registrations using the same phone number.
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.phone, 0)
  );

  IF EXISTS (
    SELECT 1
    FROM customers c
    WHERE c.phone = NEW.phone
      AND c.id <> NEW.id
  ) THEN
    RAISE EXCEPTION
      'This phone number is already registered to another customer.'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'customers_unique_phone_guard'
      AND tgrelid = 'customers'::regclass
      AND NOT tgisinternal
  ) THEN
    CREATE TRIGGER customers_unique_phone_guard
    BEFORE INSERT OR UPDATE OF phone
    ON customers
    FOR EACH ROW
    EXECUTE FUNCTION enforce_unique_customer_phone();
  END IF;
END;
$$;



    -- Link customer accounts to original receipts.
    ALTER TABLE sales
      ADD COLUMN IF NOT EXISTS customer_id BIGINT
      REFERENCES customers(id) ON DELETE RESTRICT;

    -- Support unpaid and partially paid credit receipts.
    ALTER TABLE sales
      DROP CONSTRAINT IF EXISTS sales_payment_status_check;

    ALTER TABLE sales
      ADD CONSTRAINT sales_payment_status_check
      CHECK (
        payment_status IN (
          'paid',
          'unpaid',
          'partially_paid',
          'refunded',
          'voided'
        )
      );

    ALTER TABLE sales
      DROP CONSTRAINT IF EXISTS sales_credit_customer_check;

    ALTER TABLE sales
      ADD CONSTRAINT sales_credit_customer_check
      CHECK (
        payment_status NOT IN ('unpaid', 'partially_paid')
        OR customer_id IS NOT NULL
      );

    CREATE INDEX IF NOT EXISTS sales_customer_idx
      ON sales(customer_id, created_at DESC);

    -- Record initial credit payments and later installments.
    CREATE TABLE IF NOT EXISTS customer_debt_payments (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      customer_id BIGINT NOT NULL
        REFERENCES customers(id) ON DELETE RESTRICT,

      sale_id BIGINT NOT NULL
        REFERENCES sales(id) ON DELETE RESTRICT,

      drawer_id BIGINT NOT NULL
        REFERENCES cash_drawers(id) ON DELETE RESTRICT,

      user_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      payment_type VARCHAR(20) NOT NULL
        CHECK (payment_type IN ('initial', 'repayment')),

      amount_usd NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (amount_usd >= 0),

      amount_lbp NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (amount_lbp >= 0),

      exchange_rate_lbp_per_usd NUMERIC(14, 4) NOT NULL
        CHECK (exchange_rate_lbp_per_usd > 0),

      total_lbp_equivalent NUMERIC(14, 2) NOT NULL
        CHECK (total_lbp_equivalent > 0),

      notes TEXT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (amount_usd > 0 OR amount_lbp > 0),

      CHECK (
        total_lbp_equivalent =
        ROUND(
          amount_lbp +
          (amount_usd * exchange_rate_lbp_per_usd),
          2
        )
      )
    );

    CREATE INDEX IF NOT EXISTS debt_payments_customer_idx
      ON customer_debt_payments(customer_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS debt_payments_sale_idx
      ON customer_debt_payments(sale_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS debt_payments_drawer_idx
      ON customer_debt_payments(drawer_id);

    -- Only one initial payment record per credit receipt.
    CREATE UNIQUE INDEX IF NOT EXISTS
      debt_payments_one_initial_idx
      ON customer_debt_payments(sale_id)
      WHERE payment_type = 'initial';
  `)

  console.log('Customer credit and debt management initialized successfully.')

  // Customer repayment correction support.
  await pool.query(`
    ALTER TABLE cash_movements
    ADD COLUMN IF NOT EXISTS customer_debt_payment_id BIGINT
      REFERENCES customer_debt_payments(id) ON DELETE RESTRICT;

    CREATE INDEX IF NOT EXISTS cash_movements_debt_payment_idx
      ON cash_movements(customer_debt_payment_id)
      WHERE customer_debt_payment_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS customer_debt_payment_audit (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      customer_debt_payment_id BIGINT NOT NULL
        REFERENCES customer_debt_payments(id) ON DELETE RESTRICT,

      corrected_by BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      original_amount_usd NUMERIC(14, 2) NOT NULL,
      original_amount_lbp NUMERIC(14, 2) NOT NULL,
      original_exchange_rate NUMERIC(14, 4) NOT NULL,
      original_total_lbp_equivalent NUMERIC(14, 2) NOT NULL,
      original_notes TEXT,

      corrected_amount_usd NUMERIC(14, 2) NOT NULL,
      corrected_amount_lbp NUMERIC(14, 2) NOT NULL,
      corrected_exchange_rate NUMERIC(14, 4) NOT NULL,
      corrected_total_lbp_equivalent NUMERIC(14, 2) NOT NULL,
      corrected_notes TEXT,

      correction_reason TEXT NOT NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (LENGTH(TRIM(correction_reason)) > 0)
    );

    CREATE INDEX IF NOT EXISTS
      customer_debt_payment_audit_payment_idx
    ON customer_debt_payment_audit(
      customer_debt_payment_id,
      created_at DESC
    );
  `)

  console.log('Customer repayment correction history initialized successfully.')

  // =====================================
  // 19. SUPPLIER PURCHASING AND FIFO FOUNDATION
  // =====================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS supplier_purchases (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      supplier_name VARCHAR(150),

      invoice_number VARCHAR(100),

      invoice_date DATE NOT NULL DEFAULT CURRENT_DATE,

      currency VARCHAR(3) NOT NULL
        CHECK (currency IN ('USD', 'LBP')),

      invoice_total_original NUMERIC(14, 2) NOT NULL
        CHECK (invoice_total_original > 0),

      exchange_rate_lbp_per_usd NUMERIC(14, 4) NOT NULL
        CHECK (exchange_rate_lbp_per_usd > 0),

      invoice_total_lbp NUMERIC(14, 2) NOT NULL
        CHECK (invoice_total_lbp > 0),

      created_by BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      notes TEXT,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS supplier_purchases_date_idx
      ON supplier_purchases(invoice_date DESC);

    CREATE INDEX IF NOT EXISTS supplier_purchases_supplier_idx
      ON supplier_purchases(supplier_name);


    -- Individual product lines on supplier invoices.
    CREATE TABLE IF NOT EXISTS supplier_purchase_items (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      purchase_id BIGINT NOT NULL
        REFERENCES supplier_purchases(id) ON DELETE RESTRICT,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity > 0),

      line_total_original NUMERIC(14, 2) NOT NULL
        CHECK (line_total_original > 0),

      line_total_lbp NUMERIC(14, 2) NOT NULL
        CHECK (line_total_lbp > 0),

      tva_percent NUMERIC(7, 3) NOT NULL DEFAULT 0
        CHECK (tva_percent >= 0),

      unit_cost_before_tva_lbp NUMERIC(14, 2) NOT NULL
        CHECK (unit_cost_before_tva_lbp > 0),

      tva_amount_per_unit_lbp NUMERIC(14, 2) NOT NULL DEFAULT 0
        CHECK (tva_amount_per_unit_lbp >= 0),

      calculated_unit_cost_lbp NUMERIC(14, 2) NOT NULL
        CHECK (calculated_unit_cost_lbp > 0),

      approved_unit_cost_lbp NUMERIC(14, 2) NOT NULL
        CHECK (approved_unit_cost_lbp > 0),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS supplier_purchase_items_purchase_idx
      ON supplier_purchase_items(purchase_id);

    CREATE INDEX IF NOT EXISTS supplier_purchase_items_product_idx
      ON supplier_purchase_items(product_id);


    -- Individual inventory batches for FIFO costing.
    CREATE TABLE IF NOT EXISTS product_batches (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      purchase_item_id BIGINT UNIQUE
        REFERENCES supplier_purchase_items(id) ON DELETE RESTRICT,

      batch_type VARCHAR(20) NOT NULL
CHECK (batch_type IN ('opening', 'purchase', 'adjustment')),
      original_quantity NUMERIC(14, 3) NOT NULL
        CHECK (original_quantity > 0),

     remaining_quantity NUMERIC(14, 3) NOT NULL
      CONSTRAINT product_batches_remaining_nonnegative
      CHECK (remaining_quantity >= 0),
      unit_cost_lbp NUMERIC(14, 2)
        CHECK (
          unit_cost_lbp IS NULL OR unit_cost_lbp >= 0
        ),

      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      created_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT product_batches_source_check
      CHECK (
        (
          batch_type IN ('opening', 'adjustment')
          AND purchase_item_id IS NULL
        )
        OR
        (
          batch_type = 'purchase'
          AND purchase_item_id IS NOT NULL
        )
      )
    );

    CREATE INDEX IF NOT EXISTS product_batches_fifo_idx
      ON product_batches(product_id, received_at, id)
      WHERE remaining_quantity > 0;

    CREATE INDEX IF NOT EXISTS product_batches_product_idx
      ON product_batches(product_id);


    -- Records which FIFO batches supplied each sale item.
    CREATE TABLE IF NOT EXISTS sale_batch_allocations (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_item_id BIGINT NOT NULL
        REFERENCES sale_items(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity > 0),

      unit_cost_lbp NUMERIC(14, 2)
        CHECK (
          unit_cost_lbp IS NULL OR unit_cost_lbp >= 0
        ),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS sale_batch_allocations_sale_item_idx
      ON sale_batch_allocations(sale_item_id);

    CREATE INDEX IF NOT EXISTS sale_batch_allocations_batch_idx
      ON sale_batch_allocations(batch_id);
  `)

  // ==========================================
  // FIFO Batch Expiry Tracking
  // ==========================================

  await pool.query(`
    ALTER TABLE product_batches
    ADD COLUMN IF NOT EXISTS expiry_date DATE;

    ALTER TABLE product_batches
    ADD COLUMN IF NOT EXISTS alert_date DATE;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'product_batches'::regclass
          AND conname = 'product_batches_expiry_dates_check'
      ) THEN
        ALTER TABLE product_batches
        ADD CONSTRAINT product_batches_expiry_dates_check
        CHECK (
          (
            expiry_date IS NULL
            AND alert_date IS NULL
          )
          OR
          (
            expiry_date IS NOT NULL
            AND alert_date IS NOT NULL
            AND alert_date <= expiry_date
          )
        );
      END IF;
    END
    $$;

    CREATE INDEX IF NOT EXISTS product_batches_expiry_alert_idx
      ON product_batches(alert_date, expiry_date)
      WHERE remaining_quantity > 0
        AND expiry_date IS NOT NULL;

    CREATE TABLE IF NOT EXISTS product_batch_expiry_history (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      previous_expiry_date DATE,
      new_expiry_date DATE,

      previous_alert_date DATE,
      new_alert_date DATE,

      reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) > 0),

      changed_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS
      product_batch_expiry_history_batch_idx
    ON product_batch_expiry_history(batch_id, created_at DESC);
  `)

  console.log('FIFO batch expiry tracking initialized successfully.')

  // Extend FIFO batch types for manual inventory adjustments.
  await pool.query(`
    ALTER TABLE product_batches
    DROP CONSTRAINT IF EXISTS product_batches_batch_type_check;

    ALTER TABLE product_batches
    ADD CONSTRAINT product_batches_batch_type_check
    CHECK (
      batch_type IN ('opening', 'purchase', 'adjustment')
    );

    ALTER TABLE product_batches
    DROP CONSTRAINT IF EXISTS product_batches_source_check;

    ALTER TABLE product_batches
    ADD CONSTRAINT product_batches_source_check
    CHECK (
      (
        batch_type IN ('opening', 'adjustment')
        AND purchase_item_id IS NULL
      )
      OR
      (
        batch_type = 'purchase'
        AND purchase_item_id IS NOT NULL
      )
    );
  `)

  // Allow existing FIFO batches to receive additional stock
  // without limiting remaining quantity to original quantity.
  await pool.query(`
    ALTER TABLE product_batches
    DROP CONSTRAINT IF EXISTS product_batches_check;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'product_batches'::regclass
          AND conname = 'product_batches_remaining_nonnegative'
      ) THEN
        ALTER TABLE product_batches
        ADD CONSTRAINT product_batches_remaining_nonnegative
        CHECK (remaining_quantity >= 0);
      END IF;
    END
    $$;
  `)

  console.log('FIFO batch remaining quantity constraint updated successfully.')

  console.log('Supplier purchasing and FIFO tables initialized successfully.')

  // Track FIFO batches consumed by manual stock movements.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_movement_batch_allocations (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      stock_movement_id BIGINT NOT NULL
        REFERENCES stock_movements(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity > 0),

      unit_cost_lbp NUMERIC(14, 2)
        CHECK (
          unit_cost_lbp IS NULL OR unit_cost_lbp >= 0
        ),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS stock_movement_batch_allocations_movement_idx
      ON stock_movement_batch_allocations(stock_movement_id);

    CREATE INDEX IF NOT EXISTS stock_movement_batch_allocations_batch_idx
      ON stock_movement_batch_allocations(batch_id);
  `)

  console.log('FIFO inventory adjustment history initialized successfully.')

  // Track historical purchase and selling price changes.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_price_history (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      change_type VARCHAR(30) NOT NULL
        CHECK (
          change_type IN (
            'initial',
            'product_edit',
            'supplier_purchase'
          )
        ),

      previous_purchase_price_lbp NUMERIC(14, 2),
      new_purchase_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (new_purchase_price_lbp >= 0),

      previous_selling_price_lbp NUMERIC(14, 2),
      new_selling_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (new_selling_price_lbp >= 0),

      changed_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS product_price_history_product_idx
      ON product_price_history(product_id, created_at DESC, id DESC);

    CREATE INDEX IF NOT EXISTS product_price_history_user_idx
      ON product_price_history(changed_by);
  `)

  // Allow manual stock additions to record price history.
  await pool.query(`
    ALTER TABLE product_price_history
    DROP CONSTRAINT IF EXISTS product_price_history_change_type_check;

    ALTER TABLE product_price_history
    ADD CONSTRAINT product_price_history_change_type_check
    CHECK (
      change_type IN (
        'initial',
        'product_edit',
        'supplier_purchase',
        'manual_stock_addition'
      )
    );
  `)

  console.log('Product price history types updated successfully.')

  // Track individual FIFO batch cost and quantity corrections.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_batch_adjustment_history (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      adjustment_type VARCHAR(30) NOT NULL
        CHECK (
          adjustment_type IN (
            'cost_correction',
            'quantity_correction',
            'combined_correction'
          )
        ),

      previous_unit_cost_lbp NUMERIC(14, 2),
      new_unit_cost_lbp NUMERIC(14, 2),

      previous_remaining_quantity NUMERIC(14, 3) NOT NULL
        CHECK (previous_remaining_quantity >= 0),

      new_remaining_quantity NUMERIC(14, 3) NOT NULL
        CHECK (new_remaining_quantity >= 0),

      quantity_change NUMERIC(14, 3) NOT NULL,

      reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) > 0),

      changed_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT product_batch_adjustment_cost_check
        CHECK (
          previous_unit_cost_lbp IS NULL
          OR previous_unit_cost_lbp >= 0
        ),

      CONSTRAINT product_batch_adjustment_new_cost_check
        CHECK (
          new_unit_cost_lbp IS NULL
          OR new_unit_cost_lbp >= 0
        )
    );

    CREATE INDEX IF NOT EXISTS product_batch_adjustment_history_batch_idx
      ON product_batch_adjustment_history(batch_id, created_at DESC, id DESC);

    CREATE INDEX IF NOT EXISTS product_batch_adjustment_history_user_idx
      ON product_batch_adjustment_history(changed_by);
  `)

  console.log('FIFO batch correction history initialized successfully.')

  // Allow physical stock reconciliation in batch audit history.
  await pool.query(`
    ALTER TABLE product_batch_adjustment_history
    DROP CONSTRAINT IF EXISTS product_batch_adjustment_history_adjustment_type_check;

    ALTER TABLE product_batch_adjustment_history
    ADD CONSTRAINT product_batch_adjustment_history_adjustment_type_check
    CHECK (
      adjustment_type IN (
        'cost_correction',
        'quantity_correction',
        'combined_correction',
        'physical_reconciliation'
      )
    );
  `)

  console.log('FIFO physical reconciliation audit type initialized successfully.')

  // Link an adjustment batch to the original batch selected by the Admin.
  await pool.query(`
    ALTER TABLE product_batch_adjustment_history
    ADD COLUMN IF NOT EXISTS related_batch_id BIGINT
      REFERENCES product_batches(id) ON DELETE RESTRICT;

        ALTER TABLE product_batch_adjustment_history
    ADD COLUMN IF NOT EXISTS resolved_sale_allocations INTEGER NOT NULL DEFAULT 0;

    ALTER TABLE product_batch_adjustment_history
    ADD COLUMN IF NOT EXISTS resolved_removal_allocations INTEGER NOT NULL DEFAULT 0;

    ALTER TABLE product_batch_adjustment_history
    ADD COLUMN IF NOT EXISTS resolved_addition_records INTEGER NOT NULL DEFAULT 0;

    CREATE INDEX IF NOT EXISTS product_batch_adjustment_history_related_batch_idx
      ON product_batch_adjustment_history(related_batch_id);
  `)

  // Track manually added quantities and their exact FIFO batches.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_movement_batch_additions (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      stock_movement_id BIGINT NOT NULL
        REFERENCES stock_movements(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity > 0),

      unit_cost_lbp NUMERIC(14, 2)
        CHECK (
          unit_cost_lbp IS NULL OR unit_cost_lbp >= 0
        ),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS stock_movement_batch_additions_movement_idx
      ON stock_movement_batch_additions(stock_movement_id);

    CREATE INDEX IF NOT EXISTS stock_movement_batch_additions_batch_idx
      ON stock_movement_batch_additions(batch_id);
  `)

  console.log('FIFO batch addition history initialized successfully.')

  // Allow Admin to override supplier and invoice details
  // for an individual FIFO batch without changing the
  // original supplier purchase record.
  await pool.query(`
    ALTER TABLE product_batches
    ADD COLUMN IF NOT EXISTS supplier_name_override TEXT;

    ALTER TABLE product_batches
    ADD COLUMN IF NOT EXISTS invoice_number_override TEXT;

    CREATE TABLE IF NOT EXISTS product_batch_metadata_history (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      previous_supplier_name TEXT,
      new_supplier_name TEXT,

      previous_invoice_number TEXT,
      new_invoice_number TEXT,

      reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) > 0),

      changed_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS
      product_batch_metadata_history_batch_idx
    ON product_batch_metadata_history(batch_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS
      product_batch_metadata_history_user_idx
    ON product_batch_metadata_history(changed_by);
  `)

  console.log('FIFO batch supplier and invoice override history initialized successfully.')

  // ==========================================
  // Supplier Returns and Correction History
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS supplier_returns (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      stock_movement_id BIGINT NOT NULL UNIQUE
        REFERENCES stock_movements(id) ON DELETE RESTRICT,

      supplier_name TEXT,

      invoice_number TEXT,

      original_quantity NUMERIC(14, 3) NOT NULL
        CHECK (original_quantity > 0),

      current_quantity NUMERIC(14, 3) NOT NULL
        CHECK (current_quantity >= 0),

      unit_cost_lbp NUMERIC(14, 2)
        CHECK (unit_cost_lbp IS NULL OR unit_cost_lbp >= 0),

      reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) > 0),

      created_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Allow supplier information to be absent for opening
    -- and adjustment batches without supplier records.
      ALTER TABLE supplier_returns
        ALTER COLUMN supplier_name DROP NOT NULL;

      ALTER TABLE supplier_returns
        DROP CONSTRAINT IF EXISTS supplier_returns_supplier_name_check;

    CREATE INDEX IF NOT EXISTS supplier_returns_product_idx
      ON supplier_returns(product_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS supplier_returns_batch_idx
      ON supplier_returns(batch_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS supplier_returns_supplier_idx
      ON supplier_returns(supplier_name, created_at DESC);

    CREATE TABLE IF NOT EXISTS supplier_return_corrections (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      supplier_return_id BIGINT NOT NULL
        REFERENCES supplier_returns(id) ON DELETE RESTRICT,

      previous_quantity NUMERIC(14, 3) NOT NULL
        CHECK (previous_quantity >= 0),

      new_quantity NUMERIC(14, 3) NOT NULL
        CHECK (new_quantity >= 0),

      quantity_change NUMERIC(14, 3) NOT NULL
        CHECK (quantity_change <> 0),

      stock_movement_id BIGINT NOT NULL UNIQUE
        REFERENCES stock_movements(id) ON DELETE RESTRICT,

      reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) > 0),

      changed_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT supplier_return_correction_difference_check
        CHECK (
          ABS(quantity_change - (new_quantity - previous_quantity))
          < 0.001
        )
    );

    CREATE INDEX IF NOT EXISTS supplier_return_corrections_return_idx
      ON supplier_return_corrections(
        supplier_return_id,
        created_at DESC,
        id DESC
      );

    CREATE INDEX IF NOT EXISTS supplier_return_corrections_user_idx
      ON supplier_return_corrections(changed_by);
  
  
      -- Group all batch movements belonging to one physical reconciliation.
    CREATE TABLE IF NOT EXISTS inventory_reconciliations (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      previous_stock NUMERIC(14, 3) NOT NULL
        CHECK (previous_stock >= 0),

      physical_stock NUMERIC(14, 3) NOT NULL
        CHECK (physical_stock >= 0),

      quantity_change NUMERIC(14, 3) NOT NULL
        CHECK (quantity_change <> 0),

      reason TEXT NOT NULL
        CHECK (LENGTH(TRIM(reason)) > 0),

      created_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (
        ABS(quantity_change - (physical_stock - previous_stock)) < 0.001
      )
    );

    CREATE INDEX IF NOT EXISTS inventory_reconciliations_product_idx
      ON inventory_reconciliations(product_id, created_at DESC, id DESC);

    -- Individual FIFO batch allocations belonging to a reconciliation.
    CREATE TABLE IF NOT EXISTS inventory_reconciliation_allocations (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      reconciliation_id BIGINT NOT NULL
        REFERENCES inventory_reconciliations(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      stock_movement_id BIGINT NOT NULL UNIQUE
        REFERENCES stock_movements(id) ON DELETE RESTRICT,

      previous_remaining_quantity NUMERIC(14, 3) NOT NULL
        CHECK (previous_remaining_quantity >= 0),

      quantity_change NUMERIC(14, 3) NOT NULL
        CHECK (quantity_change <> 0),

      resulting_remaining_quantity NUMERIC(14, 3) NOT NULL
        CHECK (resulting_remaining_quantity >= 0),

      unit_cost_lbp NUMERIC(14, 2),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (
        ABS(
          resulting_remaining_quantity -
          (previous_remaining_quantity + quantity_change)
        ) < 0.001
      )
    );

    CREATE INDEX IF NOT EXISTS inventory_reconciliation_allocations_group_idx
      ON inventory_reconciliation_allocations(
        reconciliation_id,
        id
      );

    CREATE INDEX IF NOT EXISTS inventory_reconciliation_allocations_batch_idx
      ON inventory_reconciliation_allocations(batch_id);
      `)

  // ==========================================
  // IMMUTABLE FIFO BATCH MOVEMENT LEDGER
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_batch_movements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      movement_type VARCHAR(40) NOT NULL
        CHECK (
          movement_type IN (
            'purchase',
            'opening',
            'addition',
            'removal',
            'physical_reconciliation',
            'supplier_return',
            'supplier_return_correction',
            'sale',
            'sale_correction',
            'voided_sale',
            'quantity_correction'
          )
        ),

      quantity_change NUMERIC(14, 3) NOT NULL
        CHECK (quantity_change <> 0),

      previous_quantity NUMERIC(14, 3) NOT NULL
        CHECK (previous_quantity >= 0),

      resulting_quantity NUMERIC(14, 3) NOT NULL
        CHECK (resulting_quantity >= 0),

      source_type VARCHAR(40) NOT NULL,

      source_id BIGINT NOT NULL,

      idempotency_key TEXT NOT NULL UNIQUE,

      stock_movement_id BIGINT
        REFERENCES stock_movements(id) ON DELETE RESTRICT,

      sale_id BIGINT
        REFERENCES sales(id) ON DELETE RESTRICT,

      supplier_return_id BIGINT
        REFERENCES supplier_returns(id) ON DELETE RESTRICT,

      supplier_return_correction_id BIGINT
        REFERENCES supplier_return_corrections(id) ON DELETE RESTRICT,

      adjustment_history_id BIGINT
        REFERENCES product_batch_adjustment_history(id) ON DELETE RESTRICT,

      reconciliation_allocation_id BIGINT
        REFERENCES inventory_reconciliation_allocations(id) ON DELETE RESTRICT,

      reason TEXT,

      created_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT product_batch_movements_balance_check
        CHECK (
          ABS(
            resulting_quantity -
            (previous_quantity + quantity_change)
          ) < 0.001
        )
    );

    CREATE INDEX IF NOT EXISTS product_batch_movements_batch_history_idx
      ON product_batch_movements(
        batch_id,
        created_at,
        id
      );

    CREATE INDEX IF NOT EXISTS product_batch_movements_source_idx
      ON product_batch_movements(
        source_type,
        source_id
      );

    CREATE INDEX IF NOT EXISTS product_batch_movements_stock_movement_idx
      ON product_batch_movements(stock_movement_id)
      WHERE stock_movement_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS product_batch_movements_sale_idx
      ON product_batch_movements(sale_id)
      WHERE sale_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS product_batch_movements_supplier_return_idx
      ON product_batch_movements(supplier_return_id)
      WHERE supplier_return_id IS NOT NULL;
  `)

  console.log('FIFO batch movement ledger initialized successfully.')

  // ==========================================
  // VIRTUAL PRODUCT OFFERS
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS product_offers (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      name VARCHAR(150) NOT NULL
        CHECK (LENGTH(TRIM(name)) > 0),

      description TEXT,

      selling_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (selling_price_lbp >= 0),

      profit_method VARCHAR(20) NOT NULL DEFAULT 'percentage'
        CHECK (profit_method IN ('percentage', 'fixed')),

      profit_value NUMERIC(14, 4) NOT NULL DEFAULT 0
        CHECK (profit_value >= 0),

      profit_currency VARCHAR(3) NOT NULL DEFAULT 'LBP'
        CHECK (profit_currency IN ('LBP', 'USD')),

      is_active BOOLEAN NOT NULL DEFAULT TRUE,

      created_by BIGINT
        REFERENCES users(id) ON DELETE SET NULL,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS product_offers_active_idx
      ON product_offers(is_active, name);


    -- Components belonging to each virtual offer.
    CREATE TABLE IF NOT EXISTS product_offer_items (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      offer_id BIGINT NOT NULL
        REFERENCES product_offers(id) ON DELETE RESTRICT,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      quantity_per_offer NUMERIC(14, 3) NOT NULL
        CHECK (quantity_per_offer > 0),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      UNIQUE (offer_id, product_id)
    );

    CREATE INDEX IF NOT EXISTS product_offer_items_offer_idx
      ON product_offer_items(offer_id);

    CREATE INDEX IF NOT EXISTS product_offer_items_product_idx
      ON product_offer_items(product_id);


    -- Allow one sale line to represent either a product or an offer.
    ALTER TABLE sale_items
      ALTER COLUMN product_id DROP NOT NULL;

    ALTER TABLE sale_items
      ADD COLUMN IF NOT EXISTS offer_id BIGINT
      REFERENCES product_offers(id) ON DELETE RESTRICT;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'sale_items'::regclass
          AND conname = 'sale_items_product_or_offer_check'
      ) THEN
        ALTER TABLE sale_items
        ADD CONSTRAINT sale_items_product_or_offer_check
        CHECK (
          (product_id IS NOT NULL AND offer_id IS NULL)
          OR
          (product_id IS NULL AND offer_id IS NOT NULL)
        );
      END IF;
    END
    $$;

    CREATE INDEX IF NOT EXISTS sale_items_offer_idx
      ON sale_items(offer_id)
      WHERE offer_id IS NOT NULL;


    -- Immutable offer information saved with each receipt.
    CREATE TABLE IF NOT EXISTS sale_offer_snapshots (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_item_id BIGINT NOT NULL UNIQUE
        REFERENCES sale_items(id) ON DELETE RESTRICT,

      offer_id BIGINT NOT NULL
        REFERENCES product_offers(id) ON DELETE RESTRICT,

      offer_name VARCHAR(150) NOT NULL,

      offer_quantity NUMERIC(14, 3) NOT NULL
        CHECK (offer_quantity > 0),

      selling_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (selling_price_lbp >= 0),

      subtotal_lbp NUMERIC(14, 2) NOT NULL
        CHECK (subtotal_lbp >= 0),

      expected_purchase_cost_lbp NUMERIC(14, 2),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CHECK (
        expected_purchase_cost_lbp IS NULL
        OR expected_purchase_cost_lbp >= 0
      )
    );


    -- Immutable component details at the time of sale.
    CREATE TABLE IF NOT EXISTS sale_offer_component_snapshots (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      snapshot_id BIGINT NOT NULL
        REFERENCES sale_offer_snapshots(id) ON DELETE RESTRICT,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      product_name VARCHAR(150) NOT NULL,

      unit_type VARCHAR(20) NOT NULL
        CHECK (unit_type IN ('piece', 'kg')),

      quantity_per_offer NUMERIC(14, 3) NOT NULL
        CHECK (quantity_per_offer > 0),

      total_quantity NUMERIC(14, 3) NOT NULL
        CHECK (total_quantity > 0),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS sale_offer_component_snapshots_idx
      ON sale_offer_component_snapshots(snapshot_id);


    -- Exact FIFO batches consumed by each offer component.
    CREATE TABLE IF NOT EXISTS sale_offer_component_allocations (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      component_snapshot_id BIGINT NOT NULL
        REFERENCES sale_offer_component_snapshots(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity > 0),

      unit_cost_lbp NUMERIC(14, 2)
        CHECK (unit_cost_lbp IS NULL OR unit_cost_lbp >= 0),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS sale_offer_component_allocations_component_idx
      ON sale_offer_component_allocations(component_snapshot_id);

    CREATE INDEX IF NOT EXISTS sale_offer_component_allocations_batch_idx
      ON sale_offer_component_allocations(batch_id);
  `)

  console.log('Virtual offer database structures initialized successfully.')

  console.log('Supplier return management initialized successfully.')

  // Preserve FIFO batch adjustments caused by offer corrections.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sale_offer_correction_allocations (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_audit_log_id BIGINT NOT NULL
        REFERENCES sale_audit_logs(id) ON DELETE RESTRICT,

      component_snapshot_id BIGINT NOT NULL
        REFERENCES sale_offer_component_snapshots(id) ON DELETE RESTRICT,

      batch_id BIGINT NOT NULL
        REFERENCES product_batches(id) ON DELETE RESTRICT,

      quantity_change NUMERIC(14, 3) NOT NULL
        CHECK (quantity_change <> 0),

      unit_cost_lbp NUMERIC(14, 2)
        CHECK (unit_cost_lbp IS NULL OR unit_cost_lbp >= 0),

      previous_quantity NUMERIC(14, 3) NOT NULL
        CHECK (previous_quantity >= 0),

      resulting_quantity NUMERIC(14, 3) NOT NULL
        CHECK (resulting_quantity >= 0),

      idempotency_key TEXT NOT NULL UNIQUE,

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT sale_offer_correction_balance_check
        CHECK (
          ABS(resulting_quantity - (previous_quantity + quantity_change)) < 0.001
        )
    );

    CREATE INDEX IF NOT EXISTS sale_offer_correction_audit_idx
      ON sale_offer_correction_allocations(sale_audit_log_id);

    CREATE INDEX IF NOT EXISTS sale_offer_correction_component_idx
      ON sale_offer_correction_allocations(component_snapshot_id);

    CREATE INDEX IF NOT EXISTS sale_offer_correction_batch_idx
      ON sale_offer_correction_allocations(batch_id);
  `)

  console.log('Offer correction FIFO history initialized successfully.')

  // Preserve corrected commercial values for original offer sale lines.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sale_offer_correction_lines (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      sale_audit_log_id BIGINT NOT NULL
        REFERENCES sale_audit_logs(id) ON DELETE RESTRICT,

      sale_item_id BIGINT NOT NULL
        REFERENCES sale_items(id) ON DELETE RESTRICT,

      quantity NUMERIC(14, 3) NOT NULL
        CHECK (quantity >= 0),

      selling_price_lbp NUMERIC(14, 2) NOT NULL
        CHECK (selling_price_lbp >= 0),

      subtotal_lbp NUMERIC(14, 2) NOT NULL
        CHECK (subtotal_lbp >= 0),

      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      UNIQUE (sale_audit_log_id, sale_item_id)
    );

    CREATE INDEX IF NOT EXISTS sale_offer_correction_lines_item_idx
      ON sale_offer_correction_lines(sale_item_id, id DESC);

    CREATE INDEX IF NOT EXISTS sale_offer_correction_lines_audit_idx
      ON sale_offer_correction_lines(sale_audit_log_id);
  `)

  console.log('Offer correction commercial history initialized successfully.')

  // ==========================================
  // HISTORICAL DATA CLEANUP EXECUTION HISTORY
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS data_cleanup_runs (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      cutoff_date DATE NOT NULL,

      cutoff_at TIMESTAMPTZ NOT NULL,

      timezone_name TEXT NOT NULL
        CHECK (LENGTH(TRIM(timezone_name)) > 0),

      executed_by BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      administrator_name TEXT NOT NULL,

      status VARCHAR(20) NOT NULL DEFAULT 'running'
        CHECK (
          status IN (
            'running',
            'completed',
            'failed'
          )
        ),

      backup_filename TEXT NOT NULL
        CHECK (LENGTH(TRIM(backup_filename)) > 0),

      backup_sha256 VARCHAR(64) NOT NULL
        CHECK (backup_sha256 ~ '^[0-9a-fA-F]{64}$'),

      backup_verified_at TIMESTAMPTZ NOT NULL,

      report_exports JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(report_exports) = 'array'),

      preview_summary JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(preview_summary) = 'object'),

      deleted_record_counts JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(deleted_record_counts) = 'object'),

      archived_record_counts JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(archived_record_counts) = 'object'),

      integrity_results JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(integrity_results) = 'object'),

      database_size_before_bytes BIGINT
        CHECK (database_size_before_bytes >= 0),

      database_size_after_bytes BIGINT
        CHECK (database_size_after_bytes >= 0),

      cleanup_version INTEGER NOT NULL DEFAULT 1
        CHECK (cleanup_version > 0),

      error_message TEXT,

      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      completed_at TIMESTAMPTZ,

      CONSTRAINT data_cleanup_runs_completion_check
        CHECK (
          (status = 'running' AND completed_at IS NULL)
          OR
          (
            status IN ('completed', 'failed')
            AND completed_at IS NOT NULL
          )
        ),

      CONSTRAINT data_cleanup_runs_time_check
        CHECK (
          completed_at IS NULL
          OR completed_at >= started_at
        )
    );

    CREATE INDEX IF NOT EXISTS data_cleanup_runs_cutoff_idx
      ON data_cleanup_runs(cutoff_date DESC);

    CREATE INDEX IF NOT EXISTS data_cleanup_runs_started_idx
      ON data_cleanup_runs(started_at DESC);

    CREATE INDEX IF NOT EXISTS data_cleanup_runs_admin_idx
      ON data_cleanup_runs(executed_by);

    CREATE UNIQUE INDEX IF NOT EXISTS data_cleanup_runs_running_idx
      ON data_cleanup_runs(status)
      WHERE status = 'running';
  `)

  console.log('Historical data cleanup execution history initialized successfully.')

  // ==========================================
  // HISTORICAL STOCK MOVEMENT ARCHIVE
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS archived_batch_ledger_segments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    cleanup_run_id BIGINT NOT NULL
        REFERENCES data_cleanup_runs(id)
        ON DELETE RESTRICT,

    original_batch_id BIGINT NOT NULL
        CHECK (original_batch_id > 0),

    product_id BIGINT NOT NULL
        REFERENCES products(id)
        ON DELETE RESTRICT,

    previous_quantity NUMERIC NOT NULL
        CHECK (previous_quantity >= 0),

    quantity_change NUMERIC NOT NULL,

    resulting_quantity NUMERIC NOT NULL
        CHECK (resulting_quantity >= 0),

    first_movement_id BIGINT NOT NULL
        CHECK (first_movement_id > 0),

    last_movement_id BIGINT NOT NULL
        CHECK (last_movement_id > 0),

    first_movement_at TIMESTAMPTZ NOT NULL,

    last_movement_at TIMESTAMPTZ NOT NULL,

    original_record_count BIGINT NOT NULL
        CHECK (original_record_count > 0),

    archived_at TIMESTAMPTZ NOT NULL
        DEFAULT NOW(),

    CONSTRAINT archived_ledger_quantity_balance
        CHECK (
            previous_quantity + quantity_change
            = resulting_quantity
        ),

    CONSTRAINT archived_ledger_chronological_order
        CHECK (
            (first_movement_at, first_movement_id)
            <=
            (last_movement_at, last_movement_id)
        ),

    CONSTRAINT archived_ledger_single_record_consistency
        CHECK (
            (
                original_record_count = 1
                AND first_movement_id = last_movement_id
                AND first_movement_at = last_movement_at
            )
            OR
            (
                original_record_count > 1
                AND first_movement_id <> last_movement_id
            )
        ),

    CONSTRAINT archived_ledger_unique_first_movement
        UNIQUE (first_movement_id),

    CONSTRAINT archived_ledger_unique_last_movement
        UNIQUE (last_movement_id)
);

CREATE INDEX IF NOT EXISTS archived_ledger_batch_history_idx
ON archived_batch_ledger_segments (
    original_batch_id,
    first_movement_at,
    first_movement_id
);

CREATE INDEX IF NOT EXISTS archived_ledger_cleanup_run_idx
ON archived_batch_ledger_segments (
    cleanup_run_id
);

CREATE INDEX IF NOT EXISTS archived_ledger_product_idx
ON archived_batch_ledger_segments (
    product_id
);

CREATE TABLE IF NOT EXISTS archived_stock_movements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      cleanup_run_id BIGINT NOT NULL
        REFERENCES data_cleanup_runs(id) ON DELETE RESTRICT,

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      quantity_before NUMERIC NOT NULL
        CHECK (quantity_before >= 0),

      quantity_change NUMERIC NOT NULL,

      quantity_after NUMERIC NOT NULL
        CHECK (quantity_after >= 0),

      first_movement_id BIGINT NOT NULL
        CHECK (first_movement_id > 0),

      last_movement_id BIGINT NOT NULL
        CHECK (last_movement_id > 0),

      first_movement_at TIMESTAMPTZ NOT NULL,

      last_movement_at TIMESTAMPTZ NOT NULL,

      original_record_count BIGINT NOT NULL
        CHECK (original_record_count > 0),

      archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT archived_stock_movements_balance_check
        CHECK (
          quantity_after =
          quantity_before + quantity_change
        ),

      CONSTRAINT archived_stock_movements_order_check
        CHECK (
          first_movement_at < last_movement_at
          OR (
            first_movement_at = last_movement_at
            AND first_movement_id <= last_movement_id
          )
        ),

      CONSTRAINT archived_stock_movements_unique_start
        UNIQUE (first_movement_id),

      CONSTRAINT archived_stock_movements_unique_end
        UNIQUE (last_movement_id)
    );

    CREATE INDEX IF NOT EXISTS archived_stock_movements_product_idx
      ON archived_stock_movements(
        product_id,
        first_movement_at,
        first_movement_id
      );

    CREATE INDEX IF NOT EXISTS archived_stock_movements_run_idx
      ON archived_stock_movements(cleanup_run_id);

    CREATE INDEX IF NOT EXISTS archived_stock_movements_date_idx
      ON archived_stock_movements(last_movement_at);
  `)
  console.log('Historical stock movement archive initialized successfully.')

  // ==========================================
  // HISTORICAL CASH MOVEMENT ARCHIVE
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS archived_cash_movements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      cleanup_run_id BIGINT NOT NULL
        REFERENCES data_cleanup_runs(id) ON DELETE RESTRICT,

      drawer_id BIGINT NOT NULL
        REFERENCES cash_drawers(id) ON DELETE RESTRICT,

      user_id BIGINT NOT NULL
        REFERENCES users(id) ON DELETE RESTRICT,

      archive_year INTEGER NOT NULL
        CHECK (archive_year > 0),

      movement_type VARCHAR(30) NOT NULL
        CHECK (
          movement_type IN (
            'sale_payment',
            'change_returned'
          )
        ),

      currency VARCHAR(3) NOT NULL
        CHECK (currency IN ('USD', 'LBP')),

      direction VARCHAR(3) NOT NULL
        CHECK (direction IN ('IN', 'OUT')),

      financial_category VARCHAR(40) NOT NULL
        CHECK (
          financial_category IN (
            'void_reversal',
            'correction_settlement',
            'customer_debt_repayment',
            'other'
          )
        ),

      total_amount NUMERIC NOT NULL
        CHECK (total_amount >= 0),

      original_record_count BIGINT NOT NULL
        CHECK (original_record_count > 0),

      first_movement_at TIMESTAMPTZ NOT NULL,

      last_movement_at TIMESTAMPTZ NOT NULL,

      archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT archived_cash_movements_date_check
        CHECK (
          first_movement_at <= last_movement_at
        ),

      CONSTRAINT archived_cash_movements_unique_group
        UNIQUE (
          cleanup_run_id,
          drawer_id,
          user_id,
          archive_year,
          movement_type,
          currency,
          direction,
          financial_category
        )
    );

    CREATE INDEX IF NOT EXISTS archived_cash_movements_drawer_idx
      ON archived_cash_movements(drawer_id);

    CREATE INDEX IF NOT EXISTS archived_cash_movements_user_idx
      ON archived_cash_movements(user_id);

    CREATE INDEX IF NOT EXISTS archived_cash_movements_year_idx
      ON archived_cash_movements(archive_year);

    CREATE INDEX IF NOT EXISTS archived_cash_movements_run_idx
      ON archived_cash_movements(cleanup_run_id);
  `)

  console.log('Historical cash movement archive initialized successfully.')

  // ==========================================
  // HISTORICAL FIFO BATCH MOVEMENT ARCHIVE
  // ==========================================

  await pool.query(`
    CREATE TABLE IF NOT EXISTS archived_batch_movements (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

      cleanup_run_id BIGINT NOT NULL
        REFERENCES data_cleanup_runs(id) ON DELETE RESTRICT,

      original_batch_id BIGINT NOT NULL
        CHECK (original_batch_id > 0),

      product_id BIGINT NOT NULL
        REFERENCES products(id) ON DELETE RESTRICT,

      purchase_item_id BIGINT
        REFERENCES supplier_purchase_items(id) ON DELETE RESTRICT,

      batch_type VARCHAR(30) NOT NULL
        CHECK (
          batch_type IN (
            'purchase',
            'opening',
            'adjustment'
          )
        ),

      archive_year INTEGER NOT NULL
        CHECK (archive_year > 0),

      source_kind VARCHAR(40) NOT NULL
        CHECK (
          source_kind IN (
            'standard_sale_allocation',
            'offer_sale_allocation',
            'offer_correction_allocation',
            'batch_movement_ledger'
          )
        ),

      movement_type VARCHAR(40) NOT NULL
        CHECK (
          movement_type IN (
            'sale',
            'sale_correction',
            'voided_sale'
          )
        ),

      batch_original_quantity NUMERIC NOT NULL
        CHECK (batch_original_quantity >= 0),

      batch_remaining_quantity_at_cleanup NUMERIC NOT NULL
        CHECK (batch_remaining_quantity_at_cleanup >= 0),

      batch_unit_cost_lbp NUMERIC
        CHECK (
          batch_unit_cost_lbp IS NULL
          OR batch_unit_cost_lbp >= 0
        ),

      batch_received_at TIMESTAMPTZ NOT NULL,

      batch_created_at TIMESTAMPTZ NOT NULL,

      batch_expiry_date DATE,

      supplier_name TEXT,

      invoice_number TEXT,

      quantity_removed NUMERIC NOT NULL DEFAULT 0
        CHECK (quantity_removed >= 0),

      quantity_restored NUMERIC NOT NULL DEFAULT 0
        CHECK (quantity_restored >= 0),

      net_quantity_change NUMERIC NOT NULL,

      removed_cost_lbp NUMERIC
        CHECK (
          removed_cost_lbp IS NULL
          OR removed_cost_lbp >= 0
        ),

      restored_cost_lbp NUMERIC
        CHECK (
          restored_cost_lbp IS NULL
          OR restored_cost_lbp >= 0
        ),

      original_record_count BIGINT NOT NULL
        CHECK (original_record_count > 0),

      first_movement_at TIMESTAMPTZ NOT NULL,

      last_movement_at TIMESTAMPTZ NOT NULL,

      archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

      CONSTRAINT archived_batch_movements_quantity_check
        CHECK (
          net_quantity_change =
          quantity_restored - quantity_removed
        ),

      CONSTRAINT archived_batch_movements_date_check
        CHECK (
          first_movement_at <= last_movement_at
        ),

      CONSTRAINT archived_batch_movements_unique_group
        UNIQUE (
          cleanup_run_id,
          original_batch_id,
          archive_year,
          source_kind,
          movement_type
        )
    );

    CREATE INDEX IF NOT EXISTS archived_batch_movements_batch_idx
      ON archived_batch_movements(original_batch_id);

    CREATE INDEX IF NOT EXISTS archived_batch_movements_product_idx
      ON archived_batch_movements(product_id);

    CREATE INDEX IF NOT EXISTS archived_batch_movements_purchase_idx
      ON archived_batch_movements(purchase_item_id)
      WHERE purchase_item_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS archived_batch_movements_year_idx
      ON archived_batch_movements(archive_year);

    CREATE INDEX IF NOT EXISTS archived_batch_movements_run_idx
      ON archived_batch_movements(cleanup_run_id);
  `)

  console.log('Historical FIFO batch movement archive initialized successfully.')

  // Preserve additional original FIFO batch metadata.
  await pool.query(`
    ALTER TABLE archived_batch_movements
      ADD COLUMN IF NOT EXISTS batch_alert_date DATE,
      ADD COLUMN IF NOT EXISTS supplier_name_override TEXT,
      ADD COLUMN IF NOT EXISTS invoice_number_override TEXT,
      ADD COLUMN IF NOT EXISTS batch_created_by BIGINT;
  `)

  console.log('Historical FIFO batch archive metadata initialized successfully.')

  // Distinguish legacy FIFO history from modern ledger history.
  await pool.query(`
    ALTER TABLE public.archived_batch_movements
      ADD COLUMN IF NOT EXISTS history_representation
        VARCHAR(30) NOT NULL DEFAULT 'legacy_fifo';

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid =
          'public.archived_batch_movements'::regclass
          AND conname =
            'archived_batch_movements_history_rep_check'
      ) THEN
        ALTER TABLE public.archived_batch_movements
          ADD CONSTRAINT archived_batch_movements_history_rep_check
          CHECK (
            history_representation IN (
              'legacy_fifo',
              'modern_ledger'
            )
          );
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid =
          'public.archived_batch_movements'::regclass
          AND conname =
            'archived_batch_movements_unique_group'
          AND pg_get_constraintdef(oid) =
            'UNIQUE (cleanup_run_id, original_batch_id, archive_year, source_kind, movement_type)'
      ) THEN
        ALTER TABLE public.archived_batch_movements
          DROP CONSTRAINT archived_batch_movements_unique_group;

        ALTER TABLE public.archived_batch_movements
          ADD CONSTRAINT archived_batch_movements_unique_group
          UNIQUE (
            cleanup_run_id,
            original_batch_id,
            archive_year,
            source_kind,
            movement_type,
            history_representation
          );
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid =
          'public.archived_batch_movements'::regclass
          AND conname =
            'archived_batch_movements_unique_group'
          AND pg_get_constraintdef(oid) =
            'UNIQUE (cleanup_run_id, original_batch_id, archive_year, source_kind, movement_type, history_representation)'
      ) THEN
        RAISE EXCEPTION
          'Unexpected FIFO archive uniqueness constraint';
      END IF;
    END $$;
  `)

  console.log('Historical FIFO history classification initialized successfully.')

}
