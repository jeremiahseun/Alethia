import { useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from "react-router";
import { AdminPage } from "./features/admin/AdminPage";
import { AgencyPage } from "./features/agency/AgencyPage";
import { InviteAcceptPage } from "./features/auth/InviteAcceptPage";
import { MfaSetupPage } from "./features/auth/MfaSetupPage";
import { PasswordResetPage } from "./features/auth/PasswordResetPage";
import { SignInPage } from "./features/auth/SignInPage";
import { ClinicalCasePage } from "./features/clinical/ClinicalCasePage";
import { ClinicalQueuePage } from "./features/clinical/ClinicalQueuePage";
import { ProctorPage } from "./features/proctor/ProctorPage";
import { StationPage } from "./features/station/StationPage";
import { VerifyPage } from "./features/verify/VerifyPage";
import { registerAuthRedirectHandler } from "./services/http";
import { initGlobalErrorHandlers, observability } from "./services/observability";

function AppLifecycle(): null {
  const navigate = useNavigate();

  useEffect(() => {
    registerAuthRedirectHandler((targetPath) => {
      navigate(targetPath, { replace: true });
    });
    const teardownTelemetry = initGlobalErrorHandlers(observability);

    return () => {
      registerAuthRedirectHandler(null);
      teardownTelemetry();
    };
  }, [navigate]);

  return null;
}

export function App(): React.JSX.Element {
  return (
    <BrowserRouter>
      <AppLifecycle />
      <Routes>
        <Route path="/" element={<Navigate to="/auth" replace />} />
        <Route path="/auth" element={<SignInPage />} />
        <Route path="/mfa-setup" element={<MfaSetupPage />} />
        <Route path="/invite" element={<InviteAcceptPage />} />
        <Route path="/invite/:token" element={<InviteAcceptPage />} />
        <Route path="/reset-password" element={<PasswordResetPage />} />
        <Route path="/auth/reset" element={<PasswordResetPage />} />
        <Route path="/verify" element={<VerifyPage />} />
        <Route path="/agency" element={<AgencyPage />} />
        <Route path="/proctor" element={<ProctorPage />} />
        <Route path="/officer-station" element={<StationPage />} />
        <Route path="/clinical" element={<ClinicalQueuePage />} />
        <Route path="/clinical/cases/:id" element={<ClinicalCasePage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/auth" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
