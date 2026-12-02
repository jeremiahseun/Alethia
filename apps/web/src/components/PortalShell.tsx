import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { apiFetch } from "../services/http";
import { useAuthStore } from "../stores/authStore";
import { BrandLockup } from "./BrandLockup";

export interface PortalNavItem {
  label: string;
  to: string;
}

export interface PortalShellProps {
  roleTitle: string;
  place?: string | null;
  userName?: string | null;
  licenseNumber?: string | null;
  navItems?: PortalNavItem[];
  isError?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  children: React.ReactNode;
}

export function PortalShell({
  roleTitle,
  place,
  userName,
  licenseNumber,
  navItems,
  isError = false,
  errorMessage = "Could not reach the server. Data shown may be out of date.",
  onRetry,
  children,
}: PortalShellProps): React.JSX.Element {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const clearUser = useAuthStore((s) => s.clearUser);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [isSigningOut, setIsSigningOut] = useState(false);

  useEffect(() => {
    const handleOnline = (): void => setIsOnline(true);
    const handleOffline = (): void => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const handleSignOut = async (): Promise<void> => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    try {
      await apiFetch<{ ok: boolean }>("/api/auth/logout", {
        method: "POST",
        skipAuthRedirect: true,
      });
    } catch {
      // Clear local session regardless of network failure
    } finally {
      clearUser();
      queryClient.clear();
      navigate("/auth", { replace: true });
    }
  };

  return (
    <div className="min-h-screen bg-[var(--paper)] text-[var(--ink)]">
      <header className="border-b border-[var(--line)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-5 gap-y-3 px-6 py-3 lg:px-8">
          <BrandLockup size="md" />

          <span
            aria-hidden="true"
            className="hidden h-6 w-px bg-[var(--line)] sm:inline-block"
          />

          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="text-[16px] font-bold text-[var(--ink)]">
              {roleTitle}
            </span>
            {place ? (
              <span className="text-[15px] text-[var(--ink-2)]">{place}</span>
            ) : null}
          </div>

          {navItems && navItems.length > 0 ? (
            <nav
              aria-label={`${roleTitle} navigation`}
              className="flex flex-wrap items-center gap-4 text-[14px] font-semibold"
            >
              {navItems.map((item) => {
                const isActive = location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={isActive ? "page" : undefined}
                    className={`no-underline ${
                      isActive
                        ? "text-[var(--ink)] underline decoration-2 underline-offset-4"
                        : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center gap-4 text-[14px] text-[var(--ink-2)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor: isOnline ? "#1E6B4E" : "#962F1D",
                }}
              />
              <span>{isOnline ? "Online" : "Offline"}</span>
            </span>

            {userName ? (
              <span className="font-semibold text-[var(--ink)]">
                {userName}
                {licenseNumber ? (
                  <>
                    {" "}
                    ·{" "}
                    <span className="font-mono-code font-medium">
                      {licenseNumber}
                    </span>
                  </>
                ) : null}
              </span>
            ) : null}

            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={isSigningOut}
              className="min-h-[36px] cursor-pointer border-0 bg-transparent px-1 font-semibold text-[var(--action)] hover:text-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSigningOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] px-6 py-7 lg:px-8 lg:pb-12">
        {!isOnline || isError ? (
          <div
            role="alert"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--review-border)] bg-[var(--review-bg)] px-4 py-3 text-[14px] text-[#5C3B05]"
          >
            <p className="m-0 font-medium">
              {!isOnline
                ? "You are offline. Changes cannot be saved until your connection returns."
                : errorMessage}
            </p>
            {onRetry && isOnline ? (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[36px] cursor-pointer rounded-[6px] border border-[var(--review-border)] bg-[var(--surface)] px-3 text-[13px] font-semibold text-[#5C3B05] hover:bg-[var(--paper)]"
              >
                Retry
              </button>
            ) : null}
          </div>
        ) : null}

        {children}
      </main>
    </div>
  );
}
