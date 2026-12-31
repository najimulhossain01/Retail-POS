import React, { useState, useRef, useEffect, useCallback } from "react";
import { useNetworkStatus } from "../../hooks/useNetworkStatus";
import { getDb } from "../../services/database";
import { getSupabaseClient, isCloudSyncConfigured } from "../../services/supabaseClient";
import { getActiveLicense, DEFAULT_DEMO_LICENSE } from "../../services/licenseService";
import { DB_UPDATED_EVENT } from "../../services/syncProcessor";

interface BackendHealthState {
    sqliteOk: boolean;
    sqliteLatencyMs: number | null;
    sqliteError: string | null;
    pendingQueueCount: number;
    cloudStatus: "connected" | "offline" | "demo" | "unconfigured" | "error";
    cloudDetail: string;
}

const INITIAL_BACKEND_HEALTH: BackendHealthState = {
    sqliteOk: true,
    sqliteLatencyMs: null,
    sqliteError: null,
    pendingQueueCount: 0,
    cloudStatus: "offline",
    cloudDetail: "Checking...",
};

export async function probeBackendHealth(internetOnline: boolean): Promise<BackendHealthState> {
    let sqliteOk = false;
    let sqliteLatencyMs: number | null = null;
    let sqliteError: string | null = null;
    let pendingQueueCount = 0;

    try {
        const start = performance.now();
        const db = await getDb();
        await db.select("SELECT 1 AS ok;");
        sqliteLatencyMs = Math.max(0, Math.round(performance.now() - start));
        sqliteOk = true;

        try {
            const pendingRows = await db.select<{ cnt: number }[]>(
                "SELECT COUNT(*) AS cnt FROM pending_deletions;"
            );
            pendingQueueCount = Number(pendingRows?.[0]?.cnt || 0);
        } catch {
            pendingQueueCount = 0;
        }
    } catch (err: any) {
        sqliteOk = false;
        sqliteError = err?.message || "SQLite unreachable";
    }

    let cloudStatus: BackendHealthState["cloudStatus"] = "offline";
    let cloudDetail = "Offline";

    try {
        const license = await getActiveLicense();
        if (license.isDemo || license.shopId === DEFAULT_DEMO_LICENSE.shopId) {
            cloudStatus = "demo";
            cloudDetail = "Demo Mode (Offline-only)";
        } else if (!isCloudSyncConfigured) {
            cloudStatus = "unconfigured";
            cloudDetail = "Not Configured (Local Only)";
        } else if (!internetOnline) {
            cloudStatus = "offline";
            cloudDetail =
                pendingQueueCount > 0
                    ? `Offline (${pendingQueueCount} queued)`
                    : "Offline (Queued locally)";
        } else {
            const supabase = getSupabaseClient();
            if (!supabase) {
                cloudStatus = "unconfigured";
                cloudDetail = "Client unavailable";
            } else {
                const { error } = await supabase
                    .from("shops")
                    .select("id")
                    .eq("id", license.shopId)
                    .limit(1);

                if (error) {
                    cloudStatus = "error";
                    cloudDetail = error.message || "Cloud error";
                } else {
                    cloudStatus = "connected";
                    cloudDetail =
                        pendingQueueCount > 0
                            ? `Connected (${pendingQueueCount} queued)`
                            : "Active & Synced";
                }
            }
        }
    } catch (err: any) {
        cloudStatus = "error";
        cloudDetail = err?.message || "Health check failed";
    }

    return {
        sqliteOk,
        sqliteLatencyMs,
        sqliteError,
        pendingQueueCount,
        cloudStatus,
        cloudDetail,
    };
}

export function formatConnectionTypeLabel(
    isOnline: boolean,
    connectionType: string | null,
    effectiveType: string | null
): string {
    if (!isOnline) return "Disconnected";

    const cleanType = (connectionType || "").toLowerCase();
    if (cleanType === "wifi") return "Wi-Fi";
    if (cleanType === "ethernet") return "Ethernet / LAN";
    if (cleanType === "cellular") {
        return effectiveType ? `Cellular (${effectiveType.toUpperCase()})` : "Cellular";
    }

    // Desktop browsers/WebView2 expose effectiveType (speed tier) where "4g" means broadband speed, not mobile data
    if (effectiveType === "4g") return "Wi-Fi / LAN (Broadband)";
    if (effectiveType === "3g") return "Wi-Fi / LAN (Moderate)";
    if (effectiveType === "2g" || effectiveType === "slow-2g") return "Wi-Fi / LAN (Slow)";

    return "Wi-Fi / LAN";
}

export const NetworkIndicator: React.FC = () => {
    const {
        isOnline,
        signalLevel,
        statusColor,
        statusLabel,
        downlink,
        connectionType,
        effectiveType,
        latency,
        isChecking,
        checkConnection,
    } = useNetworkStatus();

    const [isOpen, setIsOpen] = useState(false);
    const [backendHealth, setBackendHealth] = useState<BackendHealthState>(INITIAL_BACKEND_HEALTH);
    const [isTestingAll, setIsTestingAll] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    const refreshBackendHealth = useCallback(
        async (onlineFlag: boolean = isOnline) => {
            const health = await probeBackendHealth(onlineFlag);
            setBackendHealth(health);
        },
        [isOnline]
    );

    useEffect(() => {
        refreshBackendHealth(isOnline);
    }, [isOnline, refreshBackendHealth]);

    useEffect(() => {
        const handleDbEvent = () => {
            refreshBackendHealth();
        };
        window.addEventListener(DB_UPDATED_EVENT, handleDbEvent);
        return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbEvent);
    }, [refreshBackendHealth]);

    // Close dropdown when clicking outside
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (
                containerRef.current &&
                !containerRef.current.contains(event.target as Node)
            ) {
                setIsOpen(false);
            }
        }
        if (isOpen) {
            document.addEventListener("mousedown", handleClickOutside);
            refreshBackendHealth();
        }
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
        };
    }, [isOpen, refreshBackendHealth]);

    async function handleTestAllConnections() {
        setIsTestingAll(true);
        try {
            await checkConnection();
            const currentOnline = typeof navigator !== "undefined" ? navigator.onLine : isOnline;
            await refreshBackendHealth(currentOnline);
        } finally {
            setIsTestingAll(false);
        }
    }

    const hasSystemWarning = !backendHealth.sqliteOk || backendHealth.cloudStatus === "error";
    const tooltipText = !backendHealth.sqliteOk
        ? `SQLite Error: ${backendHealth.sqliteError || "Unavailable"}`
        : isOnline
            ? `Internet: ${statusLabel}${downlink ? ` • ${downlink} Mbps` : ""}${latency ? ` • ${latency}ms ping` : ""} | ${backendHealth.cloudDetail}`
            : `Internet: Offline | Local SQLite: ${backendHealth.sqliteOk ? "Active" : "Error"}`;

    return (
        <div className="network-indicator-container" ref={containerRef}>
            <button
                type="button"
                className={`network-indicator-btn ${!isOnline || !backendHealth.sqliteOk
                        ? "is-offline"
                        : signalLevel >= 3 && !hasSystemWarning
                            ? "is-stable"
                            : "is-slow"
                    }`}
                onClick={() => setIsOpen((prev) => !prev)}
                title={tooltipText}
                aria-label="Connection Health Indicator"
            >
                {!isOnline ? (
                    /* Offline Wifi Icon with Slash (Red) */
                    <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="#dc2626"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="network-wifi-svg"
                    >
                        <line x1="2" y1="2" x2="22" y2="22" stroke="#dc2626" strokeWidth="2.4" />
                        <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" opacity={0.35} />
                        <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" opacity={0.35} />
                        <path d="M10.71 5.05A16 16 0 0 1 22.58 9" opacity={0.35} />
                        <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" opacity={0.35} />
                        <path d="M8.53 16.11a6 6 0 0 1 6.95 0" opacity={0.35} />
                        <circle cx="12" cy="20" r="1.5" fill="#dc2626" stroke="none" />
                    </svg>
                ) : (
                    /* Online Wifi Icon with Dynamic Signal Arcs based on net speed */
                    <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={statusColor}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="network-wifi-svg"
                    >
                        <path
                            d="M1.42 9a16 16 0 0 1 21.16 0"
                            opacity={signalLevel >= 4 ? 1 : 0.22}
                        />
                        <path
                            d="M5 12.55a11 11 0 0 1 14 0"
                            opacity={signalLevel >= 3 ? 1 : 0.22}
                        />
                        <path
                            d="M8.53 16.11a6 6 0 0 1 6.95 0"
                            opacity={signalLevel >= 2 ? 1 : 0.22}
                        />
                        <circle
                            cx="12"
                            cy="20"
                            r="1.5"
                            fill={statusColor}
                            stroke="none"
                            opacity={signalLevel >= 1 ? 1 : 0.22}
                        />
                    </svg>
                )}

                <span
                    className={`network-status-dot ${!isOnline || !backendHealth.sqliteOk
                            ? "dot-red"
                            : signalLevel >= 3 && !hasSystemWarning
                                ? "dot-green"
                                : "dot-amber"
                        }`}
                />
            </button>

            {isOpen && (
                <div className="network-popover">
                    <div className="network-popover-header">
                        <div className="network-popover-title">
                            <svg
                                width="14"
                                height="14"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <circle cx="12" cy="12" r="10" />
                                <line x1="2" y1="12" x2="22" y2="12" />
                                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                            </svg>
                            <span>Connection Health</span>
                        </div>
                        <button
                            type="button"
                            className="network-popover-close"
                            onClick={() => setIsOpen(false)}
                        >
                            ✕
                        </button>
                    </div>

                    <div className="network-popover-body">
                        <div
                            className={`network-status-banner ${!isOnline || !backendHealth.sqliteOk
                                    ? "banner-offline"
                                    : signalLevel >= 3 && !hasSystemWarning
                                        ? "banner-stable"
                                        : "banner-slow"
                                }`}
                        >
                            <div className="status-pill-indicator">
                                <span
                                    className={`status-circle ${!isOnline || !backendHealth.sqliteOk
                                            ? "bg-red"
                                            : signalLevel >= 3 && !hasSystemWarning
                                                ? "bg-green"
                                                : "bg-amber"
                                        }`}
                                />
                                <span className="status-text">
                                    {!backendHealth.sqliteOk
                                        ? "SQLite Engine Error"
                                        : !isOnline
                                            ? "Offline - Local POS Active"
                                            : `Connected (${statusLabel})`}
                                </span>
                            </div>
                            <span className="signal-bars-count">
                                {!isOnline ? "0 / 4 Bars" : `${signalLevel} / 4 Bars`}
                            </span>
                        </div>

                        <div className="network-metrics-grid">
                            <div className="metric-row">
                                <span className="metric-label">Local SQLite</span>
                                <span
                                    className="metric-value font-semibold"
                                    style={{ color: backendHealth.sqliteOk ? "#16a34a" : "#dc2626" }}
                                >
                                    {backendHealth.sqliteOk
                                        ? `Active (${backendHealth.sqliteLatencyMs ?? 0} ms)`
                                        : backendHealth.sqliteError || "Error"}
                                </span>
                            </div>

                            <div className="metric-row">
                                <span className="metric-label">Signal Quality</span>
                                <span
                                    className="metric-value font-semibold"
                                    style={{ color: statusColor }}
                                >
                                    {!isOnline
                                        ? "Disconnected"
                                        : signalLevel === 4
                                            ? "Excellent (Stable & Fast)"
                                            : signalLevel === 3
                                                ? "Good (Stable)"
                                                : signalLevel === 2
                                                    ? "Fair (Moderate Speed)"
                                                    : "Weak (Slow)"}
                                </span>
                            </div>

                            {downlink !== null && (
                                <div className="metric-row">
                                    <span className="metric-label">Est. Link Speed</span>
                                    <span className="metric-value">~{downlink} Mbps</span>
                                </div>
                            )}

                            <div className="metric-row">
                                <span className="metric-label">Latency / Ping</span>
                                <span className="metric-value">
                                    {latency !== null
                                        ? `${latency} ms`
                                        : isOnline
                                            ? isChecking
                                                ? "Testing..."
                                                : "—"
                                            : "—"}
                                </span>
                            </div>

                            <div className="metric-row">
                                <span className="metric-label">Connection Type</span>
                                <span className="metric-value">
                                    {formatConnectionTypeLabel(isOnline, connectionType, effectiveType)}
                                </span>
                            </div>

                            <div className="metric-row">
                                <span className="metric-label">Cloud Sync</span>
                                <span
                                    className="metric-value"
                                    title={backendHealth.cloudDetail}
                                    style={{
                                        maxWidth: "155px",
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                    }}
                                >
                                    {backendHealth.cloudStatus === "connected"
                                        ? `🟢 ${backendHealth.cloudDetail}`
                                        : backendHealth.cloudStatus === "demo"
                                            ? "🟡 Demo Mode (Local)"
                                            : backendHealth.cloudStatus === "unconfigured"
                                                ? "⚪ Local Only"
                                                : backendHealth.cloudStatus === "error"
                                                    ? `🟡 ${backendHealth.cloudDetail}`
                                                    : `🔴 ${backendHealth.cloudDetail}`}
                                </span>
                            </div>
                        </div>

                        <div className="network-popover-footer">
                            <button
                                type="button"
                                className="network-test-btn"
                                onClick={handleTestAllConnections}
                                disabled={isChecking || isTestingAll}
                            >
                                {isChecking || isTestingAll ? (
                                    <>
                                        <svg
                                            className="spin-icon"
                                            width="12"
                                            height="12"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="2"
                                        >
                                            <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                                        </svg>
                                        <span>Testing Connection...</span>
                                    </>
                                ) : (
                                    <>
                                        <svg
                                            width="12"
                                            height="12"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="2"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                        >
                                            <polyline points="23 4 23 10 17 10" />
                                            <polyline points="1 20 1 14 7 14" />
                                            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                                        </svg>
                                        <span>Test Connection & Ping</span>
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
