import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { BrandLockup } from "../../components/BrandLockup";
import { PortalShell } from "../../components/PortalShell";
import { useAuthStore } from "../../stores/authStore";
import { fetchCurrentUser, roleHomePath, type UserRole } from "../auth/authApi";

interface StaffPortalPlaceholderProps {
  expectedRole: UserRole;
  roleTitle: string;
  heading: string;
  description: string;
}

function StaffPortalPlaceholder({
  expectedRole,
  roleTitle,
  heading,
  description,
}: StaffPortalPlaceholderProps): React.JSX.Element {
  const navigate = useNavigate();
  const setUser = useAuthStore((s) => s.setUser);
  const storedUser = useAuthStore((s) => s.user);

  const meQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: fetchCurrentUser,
    retry: false,
  });

  useEffect(() => {
    if (meQuery.data?.user) {
      const user = meQuery.data.user;
      setUser(user);
      if (
        (user.role === "clinician" || user.role === "admin") &&
        !user.mfaEnabled
      ) {
        navigate("/mfa-setup", { replace: true });
        return;
      }
      if (user.mfaEnabled && !user.mfaVerified) {
        navigate("/auth", { replace: true });
        return;
      }
      if (user.role !== expectedRole) {
        navigate(roleHomePath(user.role), { replace: true });
      }
    }
  }, [expectedRole, meQuery.data, navigate, setUser]);

  const user = meQuery.data?.user ?? storedUser;

  return (
    <PortalShell
      roleTitle={roleTitle}
      place={user?.place}
      userName={user?.name}
      licenseNumber={user?.licenseNumber}
      isError={meQuery.isError}
      onRetry={() => void meQuery.refetch()}
    >
      <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-8">
        <h1 className="m-0 font-serif-display text-[30px] font-semibold">
          {heading}
        </h1>
        <p className="mt-2 mb-0 max-w-[640px] text-[16px] text-[var(--ink-2)]">
          {description}
        </p>
      </section>
    </PortalShell>
  );
}

export function AgencyPortalPlaceholder(): React.JSX.Element {
  return (
    <StaffPortalPlaceholder
      expectedRole="agency"
      roleTitle="Agency"
      heading="Personnel"
      description="Agency personnel directory and assessment booking workspace."
    />
  );
}

export function ProctorPortalPlaceholder(): React.JSX.Element {
  return (
    <StaffPortalPlaceholder
      expectedRole="proctor"
      roleTitle="Invigilator"
      heading="Check-in desk"
      description="CBT hall check-in, one-time PIN issuance, and workstation alerts."
    />
  );
}

export function ClinicalQueuePlaceholder(): React.JSX.Element {
  return (
    <StaffPortalPlaceholder
      expectedRole="clinician"
      roleTitle="Clinical review"
      heading="Cases to review"
      description="Prioritized clinical review queue for submitted officer assessments."
    />
  );
}

export function ClinicalCasePlaceholder(): React.JSX.Element {
  const { id } = useParams<{ id: string }>();
  return (
    <StaffPortalPlaceholder
      expectedRole="clinician"
      roleTitle="Clinical review"
      heading={`Case ${id ?? ""}`.trim()}
      description="Individual officer assessment review and determination workspace."
    />
  );
}

export function AdminPortalPlaceholder(): React.JSX.Element {
  return (
    <StaffPortalPlaceholder
      expectedRole="admin"
      roleTitle="Admin"
      heading="Accounts"
      description="Agencies, CBT centres, clinician licence verification, and audit log."
    />
  );
}

export function OfficerStationPlaceholder(): React.JSX.Element {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--paper)] text-[var(--ink)]">
      <header className="border-b border-[var(--line)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-[960px] items-center justify-between px-6 py-3.5">
          <BrandLockup size="md" />
          <span className="text-[14px] font-medium text-[var(--ink-2)]">
            Assessment workstation
          </span>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col justify-center px-6 py-12">
        <section className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-8">
          <h1 className="m-0 font-serif-display text-[30px] font-semibold">
            Officer assessment station
          </h1>
          <p className="mt-2 mb-6 text-[16px] text-[var(--ink-2)]">
            Workstation kiosk setup and assessment runner. Ask your invigilator
            for assistance if this station is not registered yet.
          </p>
          <Link to="/auth" className="text-[15px] font-semibold">
            Staff sign in
          </Link>
        </section>
      </main>
    </div>
  );
}
