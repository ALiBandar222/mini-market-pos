
import { useState } from 'react'

interface DatabaseSetupProps {
  onComplete: () => void
}

function DatabaseSetup({ onComplete }: DatabaseSetupProps): React.JSX.Element {
  const [host, setHost] = useState('localhost')
  const [port, setPort] = useState('5432')
  const [database, setDatabase] = useState('mini_market_db')
  const [user, setUser] = useState('postgres')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tested, setTested] = useState(false)
  const [message, setMessage] = useState('')
  const [success, setSuccess] = useState(false)

  const config = {
    host: host.trim(),
    port: Number(port),
    database: database.trim(),
    user: user.trim(),
    password
  }

  const handleTest = async (): Promise<void> => {
    setMessage('')
    setTested(false)

    if (
      !config.host ||
      !config.database ||
      !config.user ||
      !config.password ||
      !Number.isInteger(config.port) ||
      config.port < 1 ||
      config.port > 65535
    ) {
      setMessage('Please complete all fields with valid information.')
      setSuccess(false)
      return
    }

    setTesting(true)

    try {
      const result = await window.api.testDatabaseConfig(config)

      setMessage(result.message)
      setSuccess(result.success)
      setTested(result.success)
    } catch (error) {
      console.error(error)
      setMessage('Could not test the database connection.')
      setSuccess(false)
    } finally {
      setTesting(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    if (!tested) {
      setMessage('Please test the database connection first.')
      setSuccess(false)
      return
    }

    setSaving(true)
    setMessage('')

    try {
      const result = await window.api.saveDatabaseConfig(config)

      setMessage(result.message)
      setSuccess(result.success)

      if (result.success) {
        onComplete()
      }
    } catch (error) {
      console.error(error)
      setMessage('Could not save database configuration.')
      setSuccess(false)
    } finally {
      setSaving(false)
    }
  }

  const updateValue = (setter: (value: string) => void, value: string): void => {
    setter(value)
    setTested(false)
    setMessage('')
  }

  return (
    <div style={pageStyle}>
      <div style={cardStyle}>
        <div style={logoStyle}>M</div>

        <h1 style={titleStyle}>Mini Market POS</h1>
        <p style={subtitleStyle}>First-Time Database Setup</p>

        <p style={descriptionStyle}>
          Connect your POS application to your local PostgreSQL database.
        </p>

        <label style={labelStyle}>Database Host</label>
        <input
          style={inputStyle}
          value={host}
          onChange={(e) => updateValue(setHost, e.target.value)}
          placeholder="localhost"
        />

        <label style={labelStyle}>Port</label>
        <input
          style={inputStyle}
          type="number"
          min="1"
          max="65535"
          value={port}
          onChange={(e) => updateValue(setPort, e.target.value)}
        />

        <label style={labelStyle}>Database Name</label>
        <input
          style={inputStyle}
          value={database}
          onChange={(e) => updateValue(setDatabase, e.target.value)}
        />

        <label style={labelStyle}>Database Username</label>
        <input
          style={inputStyle}
          value={user}
          onChange={(e) => updateValue(setUser, e.target.value)}
        />

        <label style={labelStyle}>Database Password</label>

        <div style={{ position: 'relative' }}>
          <input
            style={{ ...inputStyle, paddingRight: 65 }}
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => updateValue(setPassword, e.target.value)}
            placeholder="Enter PostgreSQL password"
          />

          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            style={showPasswordStyle}
          >
            {showPassword ? 'Hide' : 'Show'}
          </button>
        </div>

        {message && (
          <p style={{
            color: success ? '#15803d' : '#dc2626',
            fontSize: 13,
            marginBottom: 15
          }}>
            {message}
          </p>
        )}

        <button
          style={testButtonStyle}
          onClick={() => void handleTest()}
          disabled={testing || saving}
        >
          {testing ? 'Testing Connection...' : 'Test Connection'}
        </button>

        <button
          style={{
            ...saveButtonStyle,
            opacity: tested && !saving ? 1 : 0.5
          }}
          onClick={() => void handleSave()}
          disabled={!tested || saving || testing}
        >
          {saving ? 'Saving Configuration...' : 'Save Configuration & Continue'}
        </button>

        <p style={footerStyle}>
          Your database password will be encrypted before being saved.
        </p>
      </div>
    </div>
  )
}

const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  padding: 20,
  background: '#DCEBFA',
  fontFamily: 'Segoe UI, Arial, sans-serif'
}

const cardStyle: React.CSSProperties = {
  width: '100%',
  maxWidth: 440,
  padding: 32,
  background: 'white',
  borderRadius: 14,
  boxShadow: '0 10px 35px rgba(0,0,0,0.08)'
}

const logoStyle: React.CSSProperties = {
  width: 55,
  height: 55,
  margin: '0 auto 15px',
  borderRadius: 12,
  background: '#2563eb',
  color: 'white',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 28,
  fontWeight: 'bold'
}

const titleStyle: React.CSSProperties = {
  textAlign: 'center',
  color: '#1e40af',
  fontSize: 25,
  marginBottom: 5
}

const subtitleStyle: React.CSSProperties = {
  textAlign: 'center',
  color: '#334155',
  fontWeight: 600,
  marginBottom: 15
}

const descriptionStyle: React.CSSProperties = {
  color: '#64748b',
  fontSize: 13,
  lineHeight: 1.5,
  marginBottom: 22,
  textAlign: 'center'
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  color: '#334155',
  fontSize: 13,
  fontWeight: 600,
  marginBottom: 7
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 43,
  padding: 11,
  marginBottom: 15,
  border: '1px solid #cbd5e1',
  borderRadius: 7,
  fontSize: 14,
  color: '#1e293b',
  background: 'white',
  boxSizing: 'border-box'
}

const showPasswordStyle: React.CSSProperties = {
  position: 'absolute',
  right: 10,
  top: 10,
  border: 'none',
  background: 'transparent',
  color: '#2563eb',
  cursor: 'pointer'
}

const testButtonStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 44,
  marginTop: 5,
  marginBottom: 12,
  border: '1px solid #2563eb',
  borderRadius: 7,
  background: 'white',
  color: '#2563eb',
  fontWeight: 600,
  cursor: 'pointer'
}

const saveButtonStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 44,
  border: 'none',
  borderRadius: 7,
  background: '#2563eb',
  color: 'white',
  fontWeight: 600,
  cursor: 'pointer'
}

const footerStyle: React.CSSProperties = {
  marginTop: 20,
  textAlign: 'center',
  color: '#94a3b8',
  fontSize: 11
}

export default DatabaseSetup
