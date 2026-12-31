import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Lock, Eye, EyeOff, LogIn, AlertCircle } from 'lucide-react';

const LAST_USER_KEY = 'pos_last_username';

export function LoginPage() {
  const [username, setUsername] = useState(() => localStorage.getItem(LAST_USER_KEY) || 'admin');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockActive, setCapsLockActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const { login, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // If user attempted to access a protected page, redirect back there after login; otherwise default to /billing
  const from = (location.state as { from?: { pathname?: string } })?.from?.pathname || '/billing';

  // Automatically redirect if already authenticated
  useEffect(() => {
    if (isAuthenticated) {
      navigate(from, { replace: true });
    }
  }, [isAuthenticated, navigate, from]);

  const handleUsernameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUsername(e.target.value);
    if (error) setError(null);
  };

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPassword(e.target.value);
    if (error) setError(null);
  };

  const checkCapsLock = (e: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockActive(e.getModifierState('CapsLock'));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanUser = username.trim();
    if (!cleanUser) {
      setError('Please enter your username / terminal ID.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await login(cleanUser, password);
      const isSuccess = typeof res === 'boolean' ? res : Boolean(res?.success);
      if (isSuccess) {
        // Remember username for next session
        try {
          localStorage.setItem(LAST_USER_KEY, cleanUser.toLowerCase());
        } catch {}
        navigate(from, { replace: true });
      } else {
        const errorMsg =
          typeof res === 'object' && res !== null && 'message' in res && typeof (res as { message?: unknown }).message === 'string'
            ? (res as { message: string }).message
            : 'Invalid username or password.';
        setError(errorMsg);
      }
    } catch {
      setError('Authentication failed. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-screen-wrapper">
      <div className="login-window">
        {/* Titlebar */}
        <div className="login-titlebar">
          <div className="login-titlebar-text">
            <Lock size={14} />
            <span>Retail POS — System Authentication</span>
          </div>
        </div>

        {/* Body */}
        <div className="login-body">
          <div className="login-header-section">
            <img src="/app-icon.png" alt="Retail POS Logo" className="login-logo" />
            <div>
              <h1 className="login-app-title">Retail POS</h1>
              <p className="login-app-subtitle">Shop Owner Sign In</p>
            </div>
          </div>

          {error && (
            <div className="login-error-banner" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>⚠️ {error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700, color: 'inherit' }}
                title="Dismiss"
              >
                ✕
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="login-form-group">
              <label className="login-label" htmlFor="username">
                Username / Terminal ID
              </label>
              <div className="login-input-wrapper">
                <input
                  id="username"
                  type="text"
                  className="login-input"
                  value={username}
                  onChange={handleUsernameChange}
                  placeholder="Enter username"
                  autoFocus={!username}
                  autoComplete="username"
                  required
                />
              </div>
            </div>

            <div className="login-form-group">
              <label className="login-label" htmlFor="password">
                Password
              </label>
              <div className="login-input-wrapper password-input-wrapper">
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  className="login-input"
                  value={password}
                  onChange={handlePasswordChange}
                  onKeyDown={checkCapsLock}
                  onKeyUp={checkCapsLock}
                  placeholder="Enter password"
                  autoFocus={Boolean(username)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  tabIndex={-1}
                  className="login-eye-toggle-btn"
                  onClick={() => setShowPassword(!showPassword)}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>

              {capsLockActive && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '0.74rem',
                    color: '#c2410c',
                    fontWeight: 600,
                    marginTop: '4px',
                  }}
                >
                  <AlertCircle size={12} />
                  <span>Caps Lock is ON</span>
                </div>
              )}
            </div>

            <div className="login-footer">
              <button
                type="submit"
                className="login-submit-btn"
                disabled={submitting}
              >
                <LogIn size={16} />
                <span>{submitting ? 'Authenticating...' : 'Sign In to Terminal'}</span>
              </button>
            </div>
          </form>

          <p className="login-support-note">
            Secure offline-first desktop POS ledger.
          </p>
        </div>
      </div>
    </div>
  );
}

export default LoginPage;
