import React, { useState, useEffect, useRef } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

type UpdateModalState = "idle" | "available" | "up_to_date" | "error" | "browser_only";

export function triggerUpdateCheck() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("check-app-updates"));
  }
}

function setCheckingStatus(checking: boolean) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("app-update-status", { detail: { checking } })
    );
  }
}

export const UpdateChecker: React.FC = () => {
  const [modalState, setModalState] = useState<UpdateModalState>("idle");
  const [updateAvailable, setUpdateAvailable] = useState<any>(null);
  const [currentVersion, setCurrentVersion] = useState("0.1.1");
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const isCheckingRef = useRef(false);

  async function checkForUpdates(silent = true) {
    if (isCheckingRef.current || downloading) return;
    isCheckingRef.current = true;
    setCheckingStatus(true);

    try {
      // Auto-updater only runs inside the native Tauri desktop app
      if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
        if (!silent) {
          setModalState("browser_only");
        }
        return;
      }

      const update = await check();
      if (update?.available) {
        setUpdateAvailable(update);
        setErrorMsg(null);
        setProgress(0);
        setDownloadedBytes(0);
        setTotalBytes(0);
        setModalState("available");
      } else if (!silent) {
        setErrorMsg(null);
        setModalState("up_to_date");
      }
    } catch (err: any) {
      console.warn("[Updater] Check failed:", err);
      if (!silent) {
        setErrorMsg(err?.message || String(err) || "Could not check for updates.");
        setModalState("error");
      }
    } finally {
      isCheckingRef.current = false;
      setCheckingStatus(false);
    }
  }

  useEffect(() => {
    getVersion()
      .then((ver) => {
        if (ver) setCurrentVersion(ver);
      })
      .catch(() => {});

    const handleManualCheck = () => checkForUpdates(false);
    window.addEventListener("check-app-updates", handleManualCheck);

    // Check quietly on startup (after 3 seconds)
    const startupTimer = setTimeout(() => {
      checkForUpdates(true);
    }, 3000);

    // Periodically check every 2 hours
    const interval = setInterval(() => {
      checkForUpdates(true);
    }, 2 * 60 * 60 * 1000);

    return () => {
      window.removeEventListener("check-app-updates", handleManualCheck);
      clearTimeout(startupTimer);
      clearInterval(interval);
    };
  }, []);

  async function handleInstallUpdate() {
    if (!updateAvailable || downloading) return;
    try {
      setDownloading(true);
      setErrorMsg(null);
      let downloaded = 0;
      let contentLength = 0;

      await updateAvailable.downloadAndInstall((event: any) => {
        switch (event.event) {
          case "Started":
            contentLength = event.data?.contentLength || 0;
            setTotalBytes(contentLength);
            break;
          case "Progress":
            downloaded += event.data?.chunkLength || 0;
            setDownloadedBytes(downloaded);
            if (contentLength > 0) {
              setProgress(Math.min(100, Math.round((downloaded / contentLength) * 100)));
            }
            break;
          case "Finished":
            setProgress(100);
            break;
        }
      });

      // Automatically restart into the newly installed version
      await relaunch();
    } catch (err: any) {
      console.error("Update download error:", err);
      setErrorMsg(err?.message || String(err) || "Failed to download and install update.");
      setDownloading(false);
    }
  }

  function closeModal() {
    if (downloading) return;
    setModalState("idle");
    setErrorMsg(null);
  }

  if (modalState === "idle") return null;

  if (modalState === "up_to_date" || modalState === "browser_only" || modalState === "error") {
    const isError = modalState === "error";
    const isBrowser = modalState === "browser_only";
    return (
      <div className="modal-backdrop" onClick={closeModal}>
        <div
          className="modal-content card"
          onClick={(e) => e.stopPropagation()}
          style={{ maxWidth: "430px" }}
        >
          <div className="modal-header">
            <h2>{isError ? "Update Check Failed" : "Software Update — Retail POS"}</h2>
            <button type="button" className="close-btn" onClick={closeModal}>
              ✕
            </button>
          </div>
          <div style={{ padding: "16px", backgroundColor: "#ffffff" }}>
            <div
              style={{
                padding: "10px 12px",
                borderRadius: "4px",
                fontSize: "0.86rem",
                lineHeight: 1.45,
                background: isError ? "#fef2f2" : isBrowser ? "#eff6ff" : "#ecfdf5",
                border: `1px solid ${
                  isError ? "#fca5a5" : isBrowser ? "#bfdbfe" : "#6ee7b7"
                }`,
                color: isError ? "#991b1b" : isBrowser ? "#1e40af" : "#065f46",
                fontWeight: 600,
              }}
            >
              {isBrowser ? (
                "Running in browser mode. Automatic updates work inside the installed Retail POS desktop app."
              ) : isError ? (
                <>
                  <div>Could not check for updates right now.</div>
                  {errorMsg && (
                    <div style={{ fontWeight: 400, marginTop: "4px", fontSize: "0.8rem" }}>
                      {errorMsg}
                    </div>
                  )}
                </>
              ) : (
                `✓ You are up to date! Retail POS v${currentVersion} is the latest version.`
              )}
            </div>

            <div className="form-actions" style={{ justifyContent: "flex-end", marginTop: "14px" }}>
              {isError && (
                <button
                  type="button"
                  className="btn secondary-btn"
                  onClick={() => {
                    setModalState("idle");
                    checkForUpdates(false);
                  }}
                >
                  Retry
                </button>
              )}
              <button type="button" className="btn primary-btn" onClick={closeModal}>
                OK
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!updateAvailable) return null;

  const totalMb = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : "?";
  const downloadedMb = (downloadedBytes / (1024 * 1024)).toFixed(1);

  return (
    <div className="modal-backdrop">
      <div className="modal-content card" style={{ maxWidth: "460px" }}>
        <div className="modal-header">
          <h2>Update Available — Retail POS</h2>
          {!downloading && (
            <button type="button" className="close-btn" onClick={closeModal}>
              ✕
            </button>
          )}
        </div>

        <div style={{ padding: "16px", backgroundColor: "#ffffff" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "50%",
                background: "linear-gradient(to bottom, #3988e3 0%, #1555a6 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#fff",
                fontWeight: 800,
                fontSize: "1.1rem",
                boxShadow: "0 2px 6px rgba(0,0,0,0.2)",
              }}
            >
              UP
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: "1rem", color: "#103c6b" }}>
                Retail POS v{updateAvailable.version}
              </div>
              <div style={{ fontSize: "0.8rem", color: "#52667d" }}>
                Installed: v{currentVersion} • Ready to download &amp; install
              </div>
            </div>
          </div>

          {updateAvailable.body && (
            <div
              style={{
                background: "#f4f8fc",
                border: "1px solid #b8cde4",
                borderRadius: "3px",
                padding: "10px",
                fontSize: "0.84rem",
                color: "#1e395b",
                marginBottom: "14px",
                maxHeight: "120px",
                overflowY: "auto",
              }}
            >
              <strong>What's New:</strong>
              <div style={{ marginTop: "4px", whiteSpace: "pre-wrap" }}>
                {updateAvailable.body}
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              style={{
                background: "#fef2f2",
                border: "1px solid #f87171",
                borderRadius: "3px",
                padding: "8px 10px",
                fontSize: "0.82rem",
                color: "#991b1b",
                marginBottom: "12px",
              }}
            >
              {errorMsg}
            </div>
          )}

          {downloading ? (
            <div style={{ marginTop: "12px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  fontSize: "0.82rem",
                  fontWeight: 600,
                  color: "#103c6b",
                  marginBottom: "6px",
                }}
              >
                <span>Downloading update... {progress}%</span>
                <span>
                  {downloadedMb} MB / {totalMb} MB
                </span>
              </div>
              <div
                style={{
                  background: "#e2eaf4",
                  border: "1px solid #7092be",
                  height: "16px",
                  borderRadius: "3px",
                  overflow: "hidden",
                  boxShadow: "inset 0 1px 3px rgba(0,0,0,0.15)",
                }}
              >
                <div
                  style={{
                    background:
                      "linear-gradient(to bottom, #5cb85c 0%, #449d44 50%, #398439 100%)",
                    width: `${progress}%`,
                    height: "100%",
                    transition: "width 0.2s ease",
                  }}
                />
              </div>
              <div
                style={{
                  fontSize: "0.75rem",
                  color: "#52667d",
                  marginTop: "6px",
                  textAlign: "center",
                }}
              >
                The app will automatically restart once installation finishes.
              </div>
            </div>
          ) : (
            <div className="form-actions" style={{ marginTop: "16px" }}>
              <button
                type="button"
                className="btn primary-btn"
                style={{ flex: 1, padding: "8px 12px", fontSize: "0.9rem", fontWeight: 700 }}
                onClick={handleInstallUpdate}
              >
                Update &amp; Restart Now
              </button>
              <button
                type="button"
                className="btn secondary-btn"
                style={{ padding: "8px 14px", fontSize: "0.88rem" }}
                onClick={closeModal}
              >
                Remind Me Later
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
