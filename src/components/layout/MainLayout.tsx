import { useState, useEffect } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../features/auth/context/AuthContext';
import {
  ShoppingCart,
  Package,
  FileText,
  Users,
  Settings,
  LogOut,
  Truck,
  UserCheck,
  TrendingUp,
  RefreshCw,
} from 'lucide-react';
import { getVersion } from '@tauri-apps/api/app';
import { NetworkIndicator } from './NetworkIndicator';
import { NotificationBell } from './NotificationBell';
import { triggerUpdateCheck } from '../common/UpdateChecker';

export function MainLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  // Real-time clock & app update status state
  const [timeStr, setTimeStr] = useState('');
  const [dateStr, setDateStr] = useState('');
  const [appVersion, setAppVersion] = useState('0.1.1');
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);

  useEffect(() => {
    getVersion()
      .then((ver) => {
        if (ver) setAppVersion(ver);
      })
      .catch(() => {});

    const handleUpdateStatus = (e: Event) => {
      const detail = (e as CustomEvent<{ checking?: boolean }>).detail;
      if (detail && typeof detail.checking === 'boolean') {
        setIsCheckingUpdate(detail.checking);
      }
    };
    window.addEventListener('app-update-status', handleUpdateStatus);
    return () => window.removeEventListener('app-update-status', handleUpdateStatus);
  }, []);

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeStr(
        now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
      setDateStr(
        now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="app-container">
      {/* Top Banner Header */}
      <header className="header">
        <div className="logo-title">
          <img src="/app-icon.png" alt="Retail POS Logo" className="app-logo" />
          <div>
            <h1>Retail POS</h1>
            <span className="subtitle">Point of Sale & Local Inventory</span>
          </div>
        </div>

        <div className="header-support-notice">
          <span>Customer Support: If you face any issue then WhatsApp / Call </span>
          <strong style={{ color: '#166534', background: '#dcfce7', padding: '1px 6px', borderRadius: '4px', border: '1px solid #86efac', letterSpacing: '0.5px' }}>
            +91 7076297524
          </strong>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {/* Live Connection Health Indicator */}
          <NetworkIndicator />

          {/* Live Notifications & Stock Alerts */}
          <NotificationBell />

          {/* Clock */}
          <div className="header-clock">
            <div className="clock-time">{timeStr}</div>
            <div className="clock-date">{dateStr}</div>
          </div>
        </div>
      </header>

      {/* Main Body Layout */}
      <div className="main-layout">
        {/* Left Navigation Sidebar */}
        <aside className="sidebar">
          <nav className="sidebar-menu">
            <NavLink
              to="/billing"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <ShoppingCart size={16} />
              <span>POS Billing</span>
            </NavLink>

            <NavLink
              to="/inventory"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <Package size={16} />
              <span>Inventory</span>
            </NavLink>

            <NavLink
              to="/sales"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <TrendingUp size={16} />
              <span>Sales Log</span>
            </NavLink>

            <NavLink
              to="/purchases"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <Truck size={16} />
              <span>Purchases</span>
            </NavLink>

            <NavLink
              to="/customers"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <Users size={16} />
              <span>Customers</span>
            </NavLink>

            <NavLink
              to="/gst-report"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <FileText size={16} />
              <span>GST Reports</span>
            </NavLink>

            <NavLink
              to="/users"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <UserCheck size={16} />
              <span>Staffs</span>
            </NavLink>

            <NavLink
              to="/settings"
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <Settings size={16} />
              <span>Settings</span>
            </NavLink>
          </nav>

          {/* Check Update, User Account Info & Logout */}
          <div className="sidebar-user-footer">
            <button
              type="button"
              className="sidebar-update-btn"
              onClick={triggerUpdateCheck}
              disabled={isCheckingUpdate}
              title={`Check for Retail POS updates (Current: v${appVersion})`}
            >
              <RefreshCw size={13} className={isCheckingUpdate ? 'spin-icon' : ''} />
              <span>{isCheckingUpdate ? 'Checking...' : 'Check Update'}</span>
              <span className="sidebar-version-tag">v{appVersion}</span>
            </button>

            <div className="sidebar-user-info">
              <div className="sidebar-user-avatar">
                {user?.name ? user.name.charAt(0).toUpperCase() : 'O'}
              </div>
              <div className="sidebar-user-text">
                <span className="sidebar-user-name">{user?.name || 'Shop Owner'}</span>
                <span className="sidebar-role-badge role-admin">
                  SHOP OWNER
                </span>
              </div>
            </div>

            <button className="sidebar-logout-btn" onClick={handleLogout}>
              <LogOut size={14} />
              <span>Log Out</span>
            </button>
          </div>
        </aside>

        {/* View Outlet */}
        <main className="content-area">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
