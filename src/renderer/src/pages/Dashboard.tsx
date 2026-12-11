import { useEffect, useState } from 'react'
import posIcon from '../assets/pos-icon.png'
import {
  LayoutDashboard,
  Package,
  Tags,
  Warehouse,
  Users,
  Receipt,
  ChartNoAxesCombined,
  Wallet,
  Settings as SettingsIcon,
  LogOut,
  Menu,
  Bell,
  ShoppingCart,
  AlertTriangle,
  DollarSign,
  RefreshCw
} from 'lucide-react'

import Reports from './Reports'
import Expenses from './Expenses'
import CashierPerformance from './CashierPerformance'
import SalesHistory from './SalesHistory'
import CashDrawer from './CashDrawer'
import Cashiers from './Cashiers'
import Inventory from './Inventory'
import Products from './Products'
import Categories from './Categories'
import Settings from './Settings'
import Customers from './Customers'
import '../assets/dashboard.css'

interface DashboardProps {
  adminName: string
  onLogout: () => void
}

interface DashboardData {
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

const navigation = [
  { name: 'Dashboard', icon: LayoutDashboard },
  { name: 'Products', icon: Package },
  { name: 'Categories', icon: Tags },
  { name: 'Inventory', icon: Warehouse },
  { name: 'Cashiers', icon: Users },
  { name: 'Customer Accounts', icon: Users },
  { name: 'Cashier Performance', icon: ChartNoAxesCombined },
  { name: 'Cash Drawer', icon: Wallet },
  { name: 'Sales History', icon: Receipt },
  { name: 'Reports', icon: ChartNoAxesCombined },
  { name: 'Expenses', icon: Wallet },
  { name: 'Settings', icon: SettingsIcon }
]

function formatUsd(value: number): string {
  return (
    '$' +
    value.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  )
}

function formatLbp(value: number): string {
  return (
    value.toLocaleString('en-US', {
      maximumFractionDigits: 0
    }) + ' LBP'
  )
}

function Dashboard({ adminName, onLogout }: DashboardProps): React.JSX.Element {
  const [activePage, setActivePage] = useState('Dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(true)

  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null)
  const [loadingDashboard, setLoadingDashboard] = useState(true)
  const [dashboardError, setDashboardError] = useState('')

  const loadDashboard = async (): Promise<void> => {
    setLoadingDashboard(true)
    setDashboardError('')

    try {
      const result = await window.api.getDashboardData()
      setDashboardData(result)
    } catch (error) {
      console.error('Dashboard loading error:', error)
      setDashboardError('Could not load dashboard information.')
    } finally {
      setLoadingDashboard(false)
    }
  }

  useEffect(() => {
    void loadDashboard()
  }, [])

  const stats = [
    {
      title: "Today's Sales",
      value: dashboardData ? formatUsd(dashboardData.todaySalesUsd) : '—',
      icon: DollarSign
    },
    {
      title: "Today's Total Sales (LBP)",
      value: dashboardData ? formatLbp(dashboardData.todaySalesLbp) : '—',
      icon: DollarSign
    },

    {
      title: 'Transactions',
      value: dashboardData ? dashboardData.todayTransactions.toLocaleString('en-US') : '—',
      icon: ShoppingCart
    },
    {
      title: 'Products',
      value: dashboardData ? dashboardData.totalProducts.toLocaleString('en-US') : '—',
      icon: Package
    }
  ]

  return (
    <div className="dashboard-layout">
      <aside className={`sidebar ${sidebarOpen ? '' : 'sidebar-closed'}`}>
        <div className="brand">
  <img
    src={posIcon}
    alt="AL-MOJTABA POS"
    className="brand-icon"
  />
  {sidebarOpen && (
    <div>
      <strong>AL-MOJTABA POS</strong>
      <span>MINI MARKET</span>
    </div>
  )}
</div>

        <div className="nav-label">MAIN MENU</div>

        <nav className="navigation">
          {navigation.map((item) => {
            const Icon = item.icon

            return (
              <button
                key={item.name}
                className={`nav-item ${activePage === item.name ? 'active' : ''}`}
                onClick={() => {
                  setActivePage(item.name)
                  if (window.innerWidth <= 768) {
                    setSidebarOpen(false)
                  }
                }}
                title={item.name}
              >
                <Icon size={19} />
                {sidebarOpen && <span>{item.name}</span>}
              </button>
            )
          })}
        </nav>

        <button className="logout-button" onClick={onLogout}>
          <LogOut size={19} />
          {sidebarOpen && <span>Log Out</span>}
        </button>
      </aside>

      {sidebarOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation menu"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main className="dashboard-main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title="Toggle sidebar"
            >
              <Menu size={21} />
            </button>
            <span className="breadcrumb">Admin / {activePage}</span>
          </div>

          <div className="topbar-right">
            <button className="icon-button" title="Notifications">
              <Bell size={20} />
            </button>

            <div className="admin-profile">
              <div className="avatar">{adminName.charAt(0).toUpperCase()}</div>
              <div className="admin-info">
                <strong>{adminName}</strong>
                <span>Administrator</span>
              </div>
            </div>
          </div>
        </header>

        <section className="page-content">
          {activePage === 'Dashboard' ? (
            <>
              <div className="page-heading">
                <div>
                  <h1>Dashboard</h1>
                  <p>Welcome back, {adminName}. Here's your store overview.</p>
                </div>

                <div className="dashboard-heading-actions">
                  <button
                    className="dashboard-refresh-btn"
                    onClick={() => void loadDashboard()}
                    disabled={loadingDashboard}
                    title="Refresh dashboard"
                  >
                    <RefreshCw size={16} />
                    Refresh
                  </button>

                  <span className="status-indicator">
                    <span /> System Online
                  </span>
                </div>
              </div>

              {dashboardError && <p className="dashboard-error">{dashboardError}</p>}

              <div className="stats-grid">
                {stats.map((stat) => {
                  const Icon = stat.icon

                  return (
                    <div className="stat-card" key={stat.title}>
                      <div className="stat-top">
                        <span>{stat.title}</span>
                        <div className="stat-icon">
                          <Icon size={21} />
                        </div>
                      </div>

                      <h2>{loadingDashboard && !dashboardData ? 'Loading...' : stat.value}</h2>
                    </div>
                  )
                })}
              </div>

              <div className="dashboard-grid">
                <div className="content-card recent-sales-card">
                  {' '}
                  <h3>Recent Sales</h3>
                  {loadingDashboard && !dashboardData ? (
                    <div className="empty-state">
                      <span>Loading recent sales...</span>
                    </div>
                  ) : dashboardError ? (
                    <div className="empty-state">
                      <strong>Unable to load sales</strong>
                    </div>
                  ) : dashboardData?.recentSales.length === 0 ? (
                    <div className="empty-state">
                      <Receipt size={38} />
                      <strong>No sales yet</strong>
                      <span>Completed transactions will appear here.</span>
                    </div>
                  ) : (
                    <div className="dashboard-sales-list">
                      {dashboardData?.recentSales.map((sale) => (
                        <div className="dashboard-sale-item" key={sale.saleNumber}>
                          <div className="dashboard-sale-icon">
                            <Receipt size={18} />
                          </div>

                          <div className="dashboard-sale-details">
                            <strong>Receipt #{sale.saleNumber}</strong>
                            <span>{sale.cashierName}</span>
                            <small>{new Date(sale.createdAt).toLocaleString()}</small>
                          </div>

                          <div className="dashboard-sale-amount">
                            <strong>{formatLbp(sale.totalLbp)}</strong>
                            <span className={`sale-status ${sale.paymentStatus}`}>
                              {sale.paymentStatus}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="content-card">
                  <h3>Inventory Overview</h3>

                  {loadingDashboard && !dashboardData ? (
                    <div className="empty-state">
                      <span>Loading inventory...</span>
                    </div>
                  ) : dashboardError ? (
                    <div className="empty-state">
                      <strong>Unable to load inventory</strong>
                    </div>
                  ) : dashboardData ? (
                    <div className="dashboard-inventory">
                      <div className="inventory-overview-item">
                        <div>
                          <Package size={19} />
                          <span>Active Products</span>
                        </div>
                        <strong>{dashboardData.inventory.totalProducts}</strong>
                      </div>

                      <div className="inventory-overview-item low">
                        <div>
                          <AlertTriangle size={19} />
                          <span>Low Stock</span>
                        </div>
                        <strong>{dashboardData.inventory.lowStock}</strong>
                      </div>

                      <div className="inventory-overview-item danger">
                        <div>
                          <Warehouse size={19} />
                          <span>Out of Stock</span>
                        </div>
                        <strong>{dashboardData.inventory.outOfStock}</strong>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : activePage === 'Categories' ? (
            <Categories />
          ) : activePage === 'Products' ? (
            <Products />
          ) : activePage === 'Inventory' ? (
            <Inventory />
          ) : activePage === 'Cashiers' ? (
            <Cashiers />
          ) : activePage === 'Customer Accounts' ? (
            <Customers />
          ) : activePage === 'Cashier Performance' ? (
            <CashierPerformance />
          ) : activePage === 'Cash Drawer' ? (
            <CashDrawer />
          ) : activePage === 'Sales History' ? (
            <SalesHistory />
          ) : activePage === 'Reports' ? (
            <Reports />
          ) : activePage === 'Expenses' ? (
            <Expenses />
          ) : activePage === 'Settings' ? (
            <Settings />
          ) : (
            <div className="page-placeholder">
              <h1>{activePage}</h1>
              <p>This section is ready for development.</p>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}

export default Dashboard
