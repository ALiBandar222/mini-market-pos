import { useEffect, useRef, useState } from 'react'
import Dashboard from './pages/Dashboard'
import Checkout from './pages/Checkout'
import DatabaseSetup from './pages/DatabaseSetup'

type LoginMode = 'admin' | 'cashier'

function App(): React.JSX.Element {
  const [loginMode, setLoginMode] = useState<LoginMode>('admin')
  const adminPasswordRef = useRef<HTMLInputElement>(null)
  const cashierPasswordRef = useRef<HTMLInputElement>(null)

  const [cashierOptions, setCashierOptions] = useState<{ id: string; full_name: string }[]>([])
  const [loadingCashiers, setLoadingCashiers] = useState(false)
  const [username, setUsername] = useState('AliBandar')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [loggedIn, setLoggedIn] = useState(false)
  const [userName, setUserName] = useState('')
  const [userRole, setUserRole] = useState<LoginMode | null>(null)

  useEffect(() => {
    if (!loggedIn) return

    const handleWindowFocus = async (): Promise<void> => {
      try {
        const session = await window.api.getSession()

        if (!session) {
          setLoggedIn(false)
          setUserName('')
          setUserRole(null)
          setUsername('AliBandar')
          setPassword('')
          setMessage('')
          setLoginMode('admin')
        }
      } catch (error) {
        console.error('Session verification failed:', error)
      }
    }

    window.addEventListener('focus', handleWindowFocus)

    return () => {
      window.removeEventListener('focus', handleWindowFocus)
    }
  }, [loggedIn])

  const [checkingAdmin, setCheckingAdmin] = useState(true)
  const [adminExists, setAdminExists] = useState(false)

  const [adminFullName, setAdminFullName] = useState('')
  const [adminUsername, setAdminUsername] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('')
  const [creatingAdmin, setCreatingAdmin] = useState(false)

  const [checkingDatabase, setCheckingDatabase] = useState(true)
  const [databaseSetupRequired, setDatabaseSetupRequired] = useState(false)
  const [databaseSetupError, setDatabaseSetupError] = useState('')

  useEffect(() => {
    if (loginMode !== 'cashier') return

    const loadCashierOptions = async (): Promise<void> => {
      setLoadingCashiers(true)

      try {
        const cashiers = await window.api.getActiveCashierOptions()

        setCashierOptions(cashiers)

        setUsername((current) =>
          cashiers.some((cashier) => cashier.full_name === current)
            ? current
            : (cashiers[0]?.full_name ?? '')
        )
      } catch (error) {
        console.error('Could not load cashier options:', error)
        setMessage('Could not load cashier accounts.')
      } finally {
        setLoadingCashiers(false)
      }
    }

    void loadCashierOptions()
  }, [loginMode])

  useEffect(() => {
    const checkDatabase = async (): Promise<void> => {
      try {
        const configured = await window.api.checkDatabaseConfig()

        setDatabaseSetupRequired(!configured)
      } catch (error) {
        console.error('Database configuration check failed:', error)
        setDatabaseSetupError('Could not check database configuration.')
      } finally {
        setCheckingDatabase(false)
      }
    }

    void checkDatabase()
  }, [])

  useEffect(() => {
    if (checkingDatabase || databaseSetupRequired || databaseSetupError) {
      return
    }

    const checkAdmin = async (): Promise<void> => {
      try {
        const exists = await window.api.hasAdmin()
        setAdminExists(exists)
      } catch (error) {
        console.error('Administrator check failed:', error)
        setDatabaseSetupError('Could not check administrator account.')
      } finally {
        setCheckingAdmin(false)
      }
    }

    void checkAdmin()
  }, [checkingDatabase, databaseSetupRequired, databaseSetupError])

  useEffect(() => {
    if (checkingDatabase || databaseSetupRequired || databaseSetupError || loggedIn) {
      return
    }

    const timer = window.setTimeout(() => {
      if (loginMode === 'admin') {
        adminPasswordRef.current?.focus()
      } else {
        cashierPasswordRef.current?.focus()
      }
    }, 100)

    return () => window.clearTimeout(timer)
  }, [loginMode, loggedIn, checkingDatabase, databaseSetupRequired, databaseSetupError])

  const handleCreateAdmin = async (): Promise<void> => {
    setMessage('')

    if (!adminFullName.trim() || !adminUsername.trim() || !adminPassword) {
      setMessage('Please complete all fields.')
      return
    }

    if (adminPassword.length < 8) {
      setMessage('Password must contain at least 8 characters.')
      return
    }

    if (adminPassword !== adminConfirmPassword) {
      setMessage('Passwords do not match.')
      return
    }

    setCreatingAdmin(true)

    try {
      const result = await window.api.createInitialAdmin(
        adminFullName,
        adminUsername,
        adminPassword
      )

      if (result.success) {
        setAdminExists(true)
        setUsername(adminUsername)
        setPassword('')
        setAdminPassword('')
        setAdminConfirmPassword('')
        setMessage('Administrator created successfully. Please sign in.')
      } else {
        setMessage(result.message)
      }
    } catch (error) {
      console.error('Administrator creation failed:', error)
      setMessage('Could not create administrator account.')
    } finally {
      setCreatingAdmin(false)
    }
  }

  const handleLogin = async (): Promise<void> => {
    setMessage('')

    if (!username.trim() || !password) {
      setMessage(
        loginMode === 'admin'
          ? 'Please enter your username and password.'
          : 'Please select your name and enter your PIN.'
      )
      return
    }

    setLoading(true)

    try {
      const result =
        loginMode === 'admin'
          ? await window.api.loginAdmin(username, password)
          : await window.api.loginCashier(username, password)

      if (result.success && result.user) {
        setUserName(result.user.fullName)
        setUserRole(loginMode)
        setLoggedIn(true)
        setPassword('')
        setUsername('AliBandar')
      } else {
        setMessage(result.message)
      }
    } catch (error) {
      console.error(error)
      setMessage('Unable to connect. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const handleLogout = async (): Promise<void> => {
    try {
      await window.api.logout()
    } catch (error) {
      console.error('Logout error:', error)
    }

    setLoggedIn(false)
    setUserName('')
    setUserRole(null)
    setUsername('AliBandar')
    setPassword('')
    setMessage('')
    setLoginMode('admin')
  }
  if (checkingDatabase) {
    return (
      <div style={pageStyle}>
        <h2 style={{ color: '#1e40af' }}>Checking database configuration...</h2>
      </div>
    )
  }

  if (databaseSetupError) {
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <h2 style={{ color: '#dc2626' }}>Database Configuration Error</h2>
          <p style={{ color: '#64748b', marginTop: 12 }}>{databaseSetupError}</p>
        </div>
      </div>
    )
  }

  if (databaseSetupRequired) {
    return <DatabaseSetup onComplete={() => setDatabaseSetupRequired(false)} />
  }

  if (checkingAdmin) {
    return (
      <div style={pageStyle}>
        <h2 style={{ color: '#1e40af' }}>Checking administrator account...</h2>
      </div>
    )
  }

  if (!adminExists) {
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <div style={{ textAlign: 'center', marginBottom: '25px' }}>
            <div style={logoStyle}>M</div>
            <h1 style={{ color: '#1e40af' }}>AL-Mojtaba</h1>
            <h2 style={{ color: '#334155', fontSize: '17px' }}>MINI MARKET</h2>
            <p style={{ color: '#64748b' }}>Create your first administrator account</p>
          </div>

          <h2 style={loginTitleStyle}>Administrator Registration</h2>

          <label style={labelStyle}>Full Name</label>
          <input
            style={inputStyle}
            value={adminFullName}
            onChange={(e) => setAdminFullName(e.target.value)}
            placeholder="Enter your full name"
          />

          <label style={labelStyle}>Username</label>
          <input
            style={inputStyle}
            value={adminUsername}
            onChange={(e) => setAdminUsername(e.target.value)}
            placeholder="Choose an administrator username"
          />

          <label style={labelStyle}>Password</label>
          <input
            style={inputStyle}
            type="password"
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
            placeholder="Minimum 8 characters"
          />

          <label style={labelStyle}>Confirm Password</label>
          <input
            style={inputStyle}
            type="password"
            value={adminConfirmPassword}
            onChange={(e) => setAdminConfirmPassword(e.target.value)}
            placeholder="Confirm your password"
          />

          {message && <p style={{ color: '#dc2626', fontSize: '13px' }}>{message}</p>}

          <button
            style={buttonStyle}
            onClick={() => void handleCreateAdmin()}
            disabled={creatingAdmin}
          >
            {creatingAdmin ? 'Creating Account...' : 'Create Administrator'}
          </button>

          <p style={footerStyle}>Authorized administrator setup</p>
        </div>
      </div>
    )
  }

  // Display the correct page after login
  if (loggedIn && userRole === 'admin') {
    return <Dashboard adminName={userName} onLogout={() => void handleLogout()} />
  }

  if (loggedIn && userRole === 'cashier') {
    return <Checkout cashierName={userName} onLogout={() => void handleLogout()} />
  }

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <div style={{ textAlign: 'center', marginBottom: '25px' }}>
          <div style={logoStyle}>M</div>

          <h1 style={{ color: '#1e40af', marginBottom: '5px' }}>AL-Mojtaba</h1>
          <h2 style={{ color: '#334155', fontSize: '17px', marginTop: '5px' }}>MINI MARKET</h2>
          <p style={{ color: '#64748b' }}>Select your account type</p>
        </div>

        {/* Login mode selection */}
        <div style={modeContainerStyle}>
          <button
            style={{
              ...modeButtonStyle,
              ...(loginMode === 'admin' ? activeModeStyle : {})
            }}
            onClick={() => {
              setLoginMode('admin')
              setUsername('AliBandar')
              setPassword('')
              setMessage('')
            }}
          >
            Admin
          </button>

          <button
            style={{
              ...modeButtonStyle,
              ...(loginMode === 'cashier' ? activeCashierStyle : {})
            }}
            onClick={() => {
              setLoginMode('cashier')
              setPassword('')
              setMessage('')
              setMessage('')
              setUsername('')
            }}
          >
            Cashier
          </button>
        </div>

        <h2 style={loginTitleStyle}>
          {loginMode === 'admin' ? 'Administrator Login' : 'Cashier Login'}
        </h2>

        {loginMode === 'admin' ? (
          <>
            <label style={labelStyle}>Username</label>
            <input
              style={inputStyle}
              placeholder="Enter your username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleLogin()
              }}
            />
          </>
        ) : (
          <>
            <label style={labelStyle}>Select Cashier</label>
            <select
              style={inputStyle}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={loadingCashiers || cashierOptions.length === 0}
            >
              {loadingCashiers ? (
                <option value="">Loading cashiers...</option>
              ) : cashierOptions.length === 0 ? (
                <option value="">No active cashiers available</option>
              ) : (
                cashierOptions.map((cashier) => (
                  <option key={cashier.id} value={cashier.full_name}>
                    {cashier.full_name}
                  </option>
                ))
              )}
            </select>
          </>
        )}

        <label style={labelStyle}>{loginMode === 'admin' ? 'Password' : 'PIN'}</label>

        <div style={{ position: 'relative' }}>
          <input
            style={{ ...inputStyle, paddingRight: '75px' }}
            ref={loginMode === 'admin' ? adminPasswordRef : cashierPasswordRef}
            type={showPassword ? 'text' : 'password'}
            inputMode={loginMode === 'cashier' ? 'numeric' : 'text'}
            maxLength={loginMode === 'cashier' ? 6 : undefined}
            placeholder={loginMode === 'admin' ? 'Enter your password' : 'Enter your 4–6 digit PIN'}
            value={password}
            onChange={(e) => {
              const value = e.target.value

              setPassword(loginMode === 'cashier' ? value.replace(/\D/g, '').slice(0, 6) : value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleLogin()
            }}
          />

          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            style={showPasswordStyle}
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>

        {message && <p style={{ color: '#dc2626', fontSize: '13px' }}>{message}</p>}

        <button
          style={{
            ...buttonStyle,
            opacity: loading ? 0.7 : 1,
            background: loginMode === 'admin' ? '#2563eb' : '#15803d'
          }}
          onClick={() => void handleLogin()}
          disabled={loading}
        >
          {loading ? 'Verifying...' : 'Sign In'}
        </button>

        <p style={footerStyle}>Authorized personnel only</p>
      </div>
    </div>
  )
}

const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  padding: '20px',
  background: '#DCEBFA',
  fontFamily: 'Segoe UI, Arial, sans-serif'
}

const cardStyle: React.CSSProperties = {
  background: '#ffffff',
  width: '100%',
  maxWidth: '400px',
  padding: '35px',
  borderRadius: '14px',
  boxShadow: '0 10px 35px rgba(0,0,0,0.08)'
}

const logoStyle: React.CSSProperties = {
  width: '55px',
  height: '55px',
  background: '#2563eb',
  color: 'white',
  borderRadius: '12px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: '28px',
  fontWeight: 'bold',
  margin: '0 auto 15px'
}

const modeContainerStyle: React.CSSProperties = {
  display: 'flex',
  gap: '10px',
  padding: '5px',
  background: '#f1f5f9',
  borderRadius: '9px',
  marginBottom: '25px'
}

const modeButtonStyle: React.CSSProperties = {
  flex: 1,
  padding: '11px',
  border: 'none',
  borderRadius: '7px',
  background: 'transparent',
  color: '#475569',
  fontWeight: '600',
  cursor: 'pointer'
}

const activeModeStyle: React.CSSProperties = {
  background: '#2563eb',
  color: 'white'
}

const activeCashierStyle: React.CSSProperties = {
  background: '#15803d',
  color: 'white'
}

const loginTitleStyle: React.CSSProperties = {
  color: '#172554',
  fontSize: '18px',
  marginBottom: '20px'
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  marginBottom: '7px',
  color: '#334155',
  fontWeight: '600',
  fontSize: '14px'
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '13px',
  marginBottom: '18px',
  border: '1px solid #cbd5e1',
  borderRadius: '7px',
  fontSize: '14px',
  color: '#1e293b',
  background: '#ffffff'
}

const buttonStyle: React.CSSProperties = {
  width: '100%',
  padding: '13px',
  marginTop: '10px',
  color: 'white',
  border: 'none',
  borderRadius: '7px',
  fontWeight: 'bold',
  cursor: 'pointer',
  fontSize: '15px'
}

const showPasswordStyle: React.CSSProperties = {
  position: 'absolute',
  right: '10px',
  top: '10px',
  border: 'none',
  background: 'transparent',
  color: '#2563eb',
  cursor: 'pointer'
}

const footerStyle: React.CSSProperties = {
  textAlign: 'center',
  color: '#94a3b8',
  fontSize: '12px',
  marginTop: '25px'
}

export default App
