import React, { useState, useCallback, useEffect } from "react";
import { Bell } from "lucide-react";
import {
    fetchSystemNotifications,
    AppNotification,
    getClearedNotificationIds,
    addClearedNotificationId,
    addClearedNotificationIds,
} from "../../services/notificationService";
import { NotificationModal } from "./NotificationModal";
import { useDbRefresh } from "../../hooks/useDbRefresh";

export const NotificationBell: React.FC = () => {
    const [notifications, setNotifications] = useState<AppNotification[]>([]);
    const [dismissedIds, setDismissedIds] = useState<Set<string>>(
        () => new Set(getClearedNotificationIds())
    );
    const [isOpen, setIsOpen] = useState(false);

    const loadNotifications = useCallback(async () => {
        try {
            const list = await fetchSystemNotifications();
            setNotifications(list);
            // Sync in-memory dismissed IDs with pruned localStorage IDs
            setDismissedIds(new Set(getClearedNotificationIds()));
        } catch (err) {
            console.error("Failed to load notifications:", err);
        }
    }, []);

    useEffect(() => {
        loadNotifications();
    }, [loadNotifications]);

    useDbRefresh(loadNotifications, 15000);

    const activeNotifications = notifications.filter(
        (n) => !dismissedIds.has(n.id)
    );

    function handleDismiss(id: string) {
        const updated = addClearedNotificationId(id);
        setDismissedIds(new Set(updated));
    }

    function handleClearAll() {
        const allIds = activeNotifications.map((n) => n.id);
        if (allIds.length === 0) return;
        const updated = addClearedNotificationIds(allIds);
        setDismissedIds(new Set(updated));
    }

    return (
        <>
            <button
                type="button"
                className="notification-bell-btn"
                onClick={() => {
                    loadNotifications();
                    setIsOpen(true);
                }}
                title={
                    activeNotifications.length > 0
                        ? `${activeNotifications.length} active alert(s) — Click to view`
                        : "Store Notifications & Alerts (All Clear)"
                }
                aria-label="Store Notifications"
            >
                <Bell size={16} />
                {activeNotifications.length > 0 && (
                    <span className="notification-badge">
                        {activeNotifications.length}
                    </span>
                )}
            </button>

            <NotificationModal
                isOpen={isOpen}
                onClose={() => setIsOpen(false)}
                notifications={activeNotifications}
                onRefresh={loadNotifications}
                onDismissNotification={handleDismiss}
                onClearAll={handleClearAll}
            />
        </>
    );
};
