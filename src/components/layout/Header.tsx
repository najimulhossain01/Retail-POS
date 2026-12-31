import React, { useEffect, useState } from "react";
import { NetworkIndicator } from "./NetworkIndicator";
import { NotificationBell } from "./NotificationBell";

export const Header: React.FC = () => {
    const [currentTime, setCurrentTime] = useState(new Date());

    useEffect(() => {
        const timer = setInterval(() => {
            setCurrentTime(new Date());
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    return (
        <header className="header">
            <div className="logo-title">
                <img src="/Retail Sathi.png" alt="Retail Sathi" className="app-logo" />
                <div>
                    <h1>Retail Sathi</h1>
                    <p className="subtitle">Inventory & Store Management</p>
                </div>
            </div>

            <div className="header-support-notice">
                <span>Customer Support: If you face any issue then WhatsApp / Call </span>
                <strong style={{ color: "#166534", background: "#dcfce7", padding: "1px 6px", borderRadius: "4px", border: "1px solid #86efac", letterSpacing: "0.5px" }}>+91 7076297524</strong>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                {/* Network Indicator (Wifi) */}
                <NetworkIndicator />

                {/* Notification Bell Button beside time */}
                <NotificationBell />

                {/* Clock */}
                <div className="header-clock">
                    <div className="clock-time">
                        {currentTime.toLocaleTimeString("en-IN", {
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                            hour12: true,
                        })}
                    </div>
                    <div className="clock-date">
                        {currentTime.toLocaleDateString("en-IN", {
                            weekday: "short",
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                        })}
                    </div>
                </div>
            </div>
        </header>
    );
};