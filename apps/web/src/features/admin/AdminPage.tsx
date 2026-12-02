import { adminInviteRequestSchema } from "@alethia/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { PortalShell } from "../../components/PortalShell";
import { StatusPill, type StatusPillVariant } from "../../components/StatusPill";
import { ApiError } from "../../services/http";
import { useAuthStore } from "../../stores/authStore";
import { fetchCurrentUser, roleHomePath } from "../auth/authApi";
import { AdminAuditView } from "./AdminAuditView";
import {
  type AdminDirectoryFilter,
  type AdminDirectoryUser,
  type AdminInviteResponse,
  createAdminInvite,
  fetchAdminDirectory,
} from "./adminApi";
import { ManageModal, type ManageTarget } from "./ManageModal";
import { RevokeCertModal } from "./RevokeCertModal";

const SERVICE_OPTIONS = [
  "Nigeria Police Force",
  "NSCDC",
  "DSS",
  "Licensed private security (ALPSPN)",
] as const;

const NIGERIA_STATES = [
  "FCT",
  "Lagos",
  "Rivers",
  "Kano",
  "Oyo",
  "Kaduna",
  "Enugu",
  "Ogun",
  "Delta",
  "Edo",
  "Anambra",
  "Borno",
  "Plateau",
  "Cross River",
  "Abia",
  "Akwa Ibom",
  "Adamawa",
  "Bauchi",
  "Bayelsa",
  "Benue",
  "Ebonyi",
  "Ekiti",
  "Gombe",
  "Imo",
  "Jigawa",
  "Katsina",
  "Kebbi",
  "Kogi",
  "Kwara",
  "Nasarawa",
  "Niger",
  "Ondo",
  "Osun",
  "Sokoto",
  "Taraba",
  "Yobe",
  "Zamfara",
] as const;

const NEW_CENTER_SENTINEL = "__new_center__";

interface DirectoryRow {
  key: string;
  name: string;
  subtitle: string;
  typeLabel: string;
  pillVariant: StatusPillVariant;
  pillLabel: string;
  target: ManageTarget;
}

function userStatusPill(u: AdminDirectoryUser): {
  variant: StatusPillVariant;
  label: string;
} {
  if (!u.isActive || u.accountStatus === "suspended") {
    return { variant: "unfit", label: "Suspended" };
  }
  if (u.accountStatus === "invited") {
    return { variant: "info", label: "Invite sent" };
  }
  if (u.accountStatus === "pending_licence") {
    return { variant: "review", label: "Pending licence" };
  }
  if (u.role === "clinician" && u.mfaEnabled) {
    return { variant: "fit", label: "Active · 2FA on" };
  }
  return { variant: "fit", label: "Active" };
}

export function AdminPage(): React.JSX.Element {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setUser = useAuthStore((s) => s.setUser);
  const storedUser = useAuthStore((s) => s.user);

  const [activeTab, setActiveTab] = useState<"accounts" | "audit">("accounts");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<AdminDirectoryFilter>("all");
  const [manageTarget, setManageTarget] = useState<ManageTarget | null>(null);
  const [revokeCertOpen, setRevokeCertOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Add to Alethia state
  const [inviteKind, setInviteKind] = useState<"agency" | "proctor" | "clinician">(
    "agency"
  );
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<{
    message: string;
    devInviteUrl?: string;
  } | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Agency form
  const [agencyName, setAgencyName] = useState("");
  const [serviceType, setServiceType] = useState<string>(SERVICE_OPTIONS[0]);
  const [agencyState, setAgencyState] = useState<string>("FCT");
  const [adminName, setAdminName] = useState("");
  const [agencyEmail, setAgencyEmail] = useState("");

  // Proctor form
  const [proctorName, setProctorName] = useState("");
  const [proctorEmail, setProctorEmail] = useState("");
  const [selectedCenterId, setSelectedCenterId] = useState<string>("");
  const [newCenterName, setNewCenterName] = useState("");
  const [newCenterAddress, setNewCenterAddress] = useState("");
  const [newCenterState, setNewCenterState] = useState("Lagos");
  const [newCenterExitCode, setNewCenterExitCode] = useState("");

  // Clinician form
  const [clinicianName, setClinicianName] = useState("");
  const [clinicianEmail, setClinicianEmail] = useState("");
  const [clinicianType, setClinicianType] = useState<"psychiatrist" | "psychologist">(
    "psychiatrist"
  );
  const [licenseNumber, setLicenseNumber] = useState("");
  const [licenceChecked, setLicenceChecked] = useState(false);

  const meQuery = useQuery({
    queryKey: ["auth", "me"],
    queryFn: fetchCurrentUser,
    retry: false,
  });

  useEffect(() => {
    const u = meQuery.data?.user;
    if (!u) return;
    setUser(u);
    if (!u.mfaEnabled) {
      navigate("/mfa-setup", { replace: true });
      return;
    }
    if (!u.mfaVerified) {
      navigate("/auth", { replace: true });
      return;
    }
    if (u.role !== "admin") {
      navigate(roleHomePath(u.role), { replace: true });
    }
  }, [meQuery.data, navigate, setUser]);

  const user = meQuery.data?.user ?? storedUser;
  const isReadyAdmin =
    user?.role === "admin" && user.mfaEnabled && user.mfaVerified;

  // Fetch full directory so centres dropdown & agency admin lookups always have full context
  const directoryQuery = useQuery({
    queryKey: ["admin", "directory"],
    queryFn: () => fetchAdminDirectory({ type: "all" }),
    enabled: isReadyAdmin,
  });

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 6000);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  const allAgencies = directoryQuery.data?.agencies ?? [];
  const allCenters = directoryQuery.data?.centers ?? [];
  const allUsers = directoryQuery.data?.users ?? [];

  const proctorsPerCenter = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of allUsers) {
      if (u.role === "proctor" && u.centerId && u.isActive) {
        map.set(u.centerId, (map.get(u.centerId) ?? 0) + 1);
      }
    }
    return map;
  }, [allUsers]);

  // Default proctor center selection when centres load
  useEffect(() => {
    if (selectedCenterId) return;
    if (allCenters.length > 0) {
      const needsProctor = allCenters.find(
        (c) => (proctorsPerCenter.get(c.id) ?? 0) === 0
      );
      setSelectedCenterId(needsProctor?.id ?? allCenters[0]!.id);
    } else {
      setSelectedCenterId(NEW_CENTER_SENTINEL);
    }
  }, [allCenters, proctorsPerCenter, selectedCenterId]);

  const directoryRows = useMemo((): DirectoryRow[] => {
    const q = search.trim().toLowerCase();
    const rows: DirectoryRow[] = [];

    const adminByAgencyId = new Map<string, AdminDirectoryUser>();
    for (const u of allUsers) {
      if (u.role === "agency" && u.agencyId && !adminByAgencyId.has(u.agencyId)) {
        adminByAgencyId.set(u.agencyId, u);
      }
    }

    if (typeFilter === "all" || typeFilter === "agency") {
      for (const agency of allAgencies) {
        const admin = adminByAgencyId.get(agency.id) ?? null;
        const subtitle = admin
          ? `Admin: ${admin.name} · ${admin.email}`
          : `${agency.serviceType} · ${agency.state}`;
        const hay = `${agency.name} ${agency.code} ${agency.state} ${agency.serviceType} ${
          admin?.name ?? ""
        } ${admin?.email ?? ""}`.toLowerCase();
        if (q && !hay.includes(q)) continue;

        rows.push({
          key: `agency-${agency.id}`,
          name: agency.name,
          subtitle,
          typeLabel: "Agency",
          pillVariant: agency.isActive ? "fit" : "unfit",
          pillLabel: agency.isActive ? "Active" : "Suspended",
          target: { kind: "agency", agency, adminUser: admin },
        });
      }
    }

    if (typeFilter === "all" || typeFilter === "center") {
      for (const center of allCenters) {
        const proctorCount = proctorsPerCenter.get(center.id) ?? 0;
        const hay = `${center.name} ${center.address} ${center.state}`.toLowerCase();
        if (q && !hay.includes(q)) continue;

        const pill = !center.isActive
          ? { variant: "unfit" as const, label: "Inactive" }
          : proctorCount === 0
            ? { variant: "review" as const, label: "Needs an invigilator" }
            : { variant: "fit" as const, label: "Accredited" };

        rows.push({
          key: `center-${center.id}`,
          name: center.name,
          subtitle: `${center.address} · ${
            proctorCount === 0
              ? "no invigilator yet"
              : `${center.workstationCount} stations`
          }`,
          typeLabel: "CBT centre",
          pillVariant: pill.variant,
          pillLabel: pill.label,
          target: { kind: "center", center },
        });
      }
    }

    if (typeFilter === "all" || typeFilter === "proctor") {
      for (const u of allUsers) {
        if (u.role !== "proctor") continue;
        const hay = `${u.name} ${u.email} ${u.centerName ?? ""}`.toLowerCase();
        if (q && !hay.includes(q)) continue;
        const pill = userStatusPill(u);
        rows.push({
          key: `proctor-${u.id}`,
          name: u.name,
          subtitle: `${u.email} · ${u.centerName ?? "Unassigned"}`,
          typeLabel: "Invigilator",
          pillVariant: pill.variant,
          pillLabel: pill.label,
          target: { kind: "user", user: u },
        });
      }
    }

    if (typeFilter === "all" || typeFilter === "clinician") {
      for (const u of allUsers) {
        if (u.role !== "clinician") continue;
        const hay = `${u.name} ${u.email} ${u.licenseNumber ?? ""} ${
          u.clinicianType ?? ""
        }`.toLowerCase();
        if (q && !hay.includes(q)) continue;
        const pill = userStatusPill(u);
        const roleTxt =
          u.clinicianType === "psychiatrist"
            ? "Psychiatrist"
            : "Clinical psychologist";
        rows.push({
          key: `clinician-${u.id}`,
          name: u.name,
          subtitle: `${roleTxt} · ${
            u.licenceVerifiedAt && u.licenseNumber
              ? u.licenseNumber
              : u.licenseNumber
                ? `${u.licenseNumber} · licence check pending`
                : "licence check pending"
          }`,
          typeLabel: "Clinician",
          pillVariant: pill.variant,
          pillLabel: pill.label,
          target: { kind: "user", user: u },
        });
      }
    }

    return rows;
  }, [allAgencies, allCenters, allUsers, proctorsPerCenter, search, typeFilter]);

  const inviteMutation = useMutation({
    mutationFn: createAdminInvite,
    onSuccess: (res: AdminInviteResponse, vars) => {
      setInviteError(null);
      setCopiedUrl(false);

      let summary: string;
      if (vars.kind === "agency") {
        summary = `${vars.adminName} will set up ${vars.agencyName}.`;
        setAgencyName("");
        setAdminName("");
        setAgencyEmail("");
      } else if (vars.kind === "proctor") {
        const ctrName = vars.newCenter
          ? vars.newCenter.name
          : allCenters.find((c) => c.id === vars.centerId)?.name ?? "the CBT centre";
        summary = `${vars.name} will run ${ctrName}.`;
        setProctorName("");
        setProctorEmail("");
        setNewCenterName("");
        setNewCenterAddress("");
        setNewCenterExitCode("");
      } else {
        summary = vars.licenceChecked
          ? `${vars.name} has been invited with verified licence ${vars.licenseNumber}.`
          : `${vars.name} stays pending until the licence box is ticked.`;
        setClinicianName("");
        setClinicianEmail("");
        setLicenseNumber("");
        setLicenceChecked(false);
      }

      setInviteSuccess({
        message: summary,
        devInviteUrl: res.devInviteUrl,
      });
      void queryClient.invalidateQueries({ queryKey: ["admin", "directory"] });
    },
    onError: (err) => {
      setInviteSuccess(null);
      setInviteError(
        err instanceof ApiError ? err.message : "Could not send invite."
      );
    },
  });

  const handleSendInvite = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setInviteSuccess(null);

    let candidate: unknown;
    if (inviteKind === "agency") {
      candidate = {
        kind: "agency",
        agencyName,
        serviceType,
        state: agencyState,
        adminName,
        email: agencyEmail,
      };
    } else if (inviteKind === "proctor") {
      const isNewCenter = selectedCenterId === NEW_CENTER_SENTINEL;
      candidate = {
        kind: "proctor",
        name: proctorName,
        email: proctorEmail,
        ...(isNewCenter
          ? {
              newCenter: {
                name: newCenterName,
                address: newCenterAddress,
                state: newCenterState,
                staffExitCode: newCenterExitCode,
              },
            }
          : { centerId: selectedCenterId }),
      };
    } else {
      candidate = {
        kind: "clinician",
        name: clinicianName,
        email: clinicianEmail,
        clinicianType,
        licenseNumber,
        licensingBody: clinicianType === "psychiatrist" ? "MDCN" : "NACCP",
        licenceChecked,
      };
    }

    const parsed = adminInviteRequestSchema.safeParse(candidate);
    if (!parsed.success) {
      setInviteError(
        parsed.error.issues[0]?.message ?? "Check all required fields."
      );
      return;
    }

    setInviteError(null);
    inviteMutation.mutate(parsed.data);
  };

  const handleCopyDevUrl = async (url: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
    } catch {
      setCopiedUrl(false);
    }
  };

  const hasError = meQuery.isError || directoryQuery.isError;
  const errorMsg =
    directoryQuery.error instanceof Error
      ? directoryQuery.error.message
      : "Could not load admin directory.";

  return (
    <PortalShell
      roleTitle="Admin"
      place="Alethia operations"
      userName={user?.name}
      isError={hasError}
      errorMessage={errorMsg}
      onRetry={() => {
        void meQuery.refetch();
        void directoryQuery.refetch();
      }}
    >
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-serif-display text-[34px] font-semibold leading-tight">
            {activeTab === "accounts" ? "Accounts" : "Audit log"}
          </h1>
          <p className="mt-1 mb-0 text-[16px] text-[var(--ink-2)]">
            {activeTab === "accounts"
              ? "Every agency, centre and person who can sign in. Each change is written to the audit log."
              : "Tamper-evident hash-chained log of authentication, clinical decisions, and administrative actions."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setRevokeCertOpen(true)}
            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[#962F1D] hover:bg-[var(--unfit-bg)]"
          >
            Revoke certificate
          </button>

          <button
            type="button"
            onClick={() =>
              setActiveTab(activeTab === "accounts" ? "audit" : "accounts")
            }
            className="min-h-[40px] cursor-pointer border-0 bg-transparent px-1 text-[15px] font-semibold text-[var(--action)] hover:text-[var(--action-hover)]"
          >
            {activeTab === "accounts" ? "Audit log" : "← Back to accounts"}
          </button>
        </div>
      </div>

      {activeTab === "audit" ? (
        <AdminAuditView />
      ) : (
        <div className="flex flex-wrap items-start gap-5">
          {/* Left Directory */}
          <section
            aria-label="Directory"
            className="min-w-0 flex-[999_1_620px] rounded-[8px] border border-[var(--line)] bg-[var(--surface)]"
          >
            <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] p-4">
              <label className="min-w-[240px] flex-1">
                <span className="sr-only">Search accounts</span>
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, email or licence no."
                  className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] text-[var(--ink)]"
                />
              </label>

              <label className="flex items-center gap-2 text-[14px] font-semibold">
                Show
                <select
                  value={typeFilter}
                  onChange={(e) =>
                    setTypeFilter(e.target.value as AdminDirectoryFilter)
                  }
                  className="h-12 w-auto rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                >
                  <option value="all">Everything</option>
                  <option value="agency">Agencies</option>
                  <option value="center">CBT centres</option>
                  <option value="proctor">Invigilators</option>
                  <option value="clinician">Clinicians</option>
                </select>
              </label>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[15px]">
                <thead>
                  <tr className="text-left text-[13px] text-[var(--ink-2)]">
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Name
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Type
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">Action</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {directoryQuery.isLoading ? (
                    <tr className="border-t border-[var(--line-subtle)]">
                      <td
                        colSpan={4}
                        className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                      >
                        Loading accounts directory...
                      </td>
                    </tr>
                  ) : directoryRows.length === 0 ? (
                    <tr className="border-t border-[var(--line-subtle)]">
                      <td
                        colSpan={4}
                        className="px-4 py-8 text-center text-[15px] text-[var(--ink-2)]"
                      >
                        No accounts match that filter.
                      </td>
                    </tr>
                  ) : (
                    directoryRows.map((row) => (
                      <tr
                        key={row.key}
                        className="border-t border-[var(--line-subtle)] hover:bg-[var(--surface-subtle)]"
                      >
                        <td className="px-4 py-3">
                          <p className="m-0 font-semibold text-[var(--ink)]">
                            {row.name}
                          </p>
                          <p className="m-0 text-[13px] text-[var(--ink-2)]">
                            {row.subtitle}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-[var(--ink-2)]">
                          {row.typeLabel}
                        </td>
                        <td className="px-4 py-3">
                          <StatusPill
                            variant={row.pillVariant}
                            label={row.pillLabel}
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setManageTarget(row.target)}
                            className="inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3.5 text-[14px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]"
                          >
                            Manage
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Right Add to Alethia card */}
          <aside
            aria-label="Add to Alethia"
            className="flex flex-[1_1_380px] flex-col gap-4 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-6"
          >
            <h2 className="m-0 text-[20px] font-bold">Add to Alethia</h2>

            <div
              role="radiogroup"
              aria-label="What are you adding?"
              className="grid grid-cols-3 gap-2"
            >
              {(
                [
                  { id: "agency", label: "Agency" },
                  { id: "proctor", label: "Invigilator" },
                  { id: "clinician", label: "Clinician" },
                ] as const
              ).map((opt) => {
                const selected = inviteKind === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setInviteKind(opt.id);
                      setInviteError(null);
                      setInviteSuccess(null);
                    }}
                    className={`min-h-[64px] cursor-pointer rounded-[6px] p-2 text-[15px] font-semibold text-[var(--ink)] ${
                      selected
                        ? "border-2 border-[var(--action)] bg-[var(--action-tint)]"
                        : "border border-[var(--field-border)] bg-[var(--surface)] hover:bg-[var(--surface-subtle)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {inviteSuccess ? (
              <div
                role="status"
                className="flex flex-col gap-2 rounded-[6px] bg-[var(--fit-bg)] px-3.5 py-3 text-[14px] text-[var(--fit-fg)]"
              >
                <p className="m-0">
                  <strong>Invite sent.</strong> {inviteSuccess.message}
                </p>
                {inviteSuccess.devInviteUrl ? (
                  <div className="rounded-[6px] border border-[#1E6B4E]/30 bg-white/80 p-2.5 text-[var(--ink)]">
                    <p className="m-0 text-[12px] font-semibold text-[var(--ink-2)]">
                      Development invite link (email bypassed):
                    </p>
                    <p className="font-mono-code mt-1 mb-2 text-[12px] break-all">
                      {inviteSuccess.devInviteUrl}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyDevUrl(inviteSuccess.devInviteUrl!)
                      }
                      className="min-h-[34px] cursor-pointer rounded-[4px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[12px] font-semibold text-[var(--ink)] hover:bg-[var(--paper)]"
                    >
                      {copiedUrl ? "Copied!" : "Copy invite link"}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {inviteError ? (
              <div
                role="alert"
                className="rounded-[6px] border border-[var(--unfit-border)] bg-[var(--unfit-bg)] px-3.5 py-2.5 text-[14px] text-[var(--unfit-fg)]"
              >
                {inviteError}
              </div>
            ) : null}

            <form
              onSubmit={handleSendInvite}
              className="flex flex-col gap-3.5"
            >
              {inviteKind === "agency" ? (
                <>
                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Agency name
                    <input
                      type="text"
                      required
                      value={agencyName}
                      onChange={(e) => setAgencyName(e.target.value)}
                      placeholder="FCT Police Command"
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Service
                    <select
                      value={serviceType}
                      onChange={(e) => setServiceType(e.target.value)}
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    >
                      {SERVICE_OPTIONS.map((svc) => (
                        <option key={svc} value={svc}>
                          {svc}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    State
                    <select
                      value={agencyState}
                      onChange={(e) => setAgencyState(e.target.value)}
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    >
                      {NIGERIA_STATES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                      Agency admin
                      <input
                        type="text"
                        required
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Sani Abdullahi"
                        className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                      />
                    </label>
                    <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                      Their work email
                      <input
                        type="email"
                        required
                        value={agencyEmail}
                        onChange={(e) => setAgencyEmail(e.target.value)}
                        placeholder="s.abdullahi@npf.gov.ng"
                        className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                      />
                    </label>
                  </div>

                  <p className="m-0 text-[13px] text-[var(--ink-2)]">
                    The agency admin adds their own officers after they accept.
                  </p>
                </>
              ) : inviteKind === "proctor" ? (
                <>
                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Full name
                    <input
                      type="text"
                      required
                      value={proctorName}
                      onChange={(e) => setProctorName(e.target.value)}
                      placeholder="Grace Udoh"
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Work email
                    <input
                      type="email"
                      required
                      value={proctorEmail}
                      onChange={(e) => setProctorEmail(e.target.value)}
                      placeholder="grace.udoh@alethia.ng"
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    CBT centre
                    <select
                      value={selectedCenterId}
                      onChange={(e) => setSelectedCenterId(e.target.value)}
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    >
                      {allCenters.map((c) => {
                        const count = proctorsPerCenter.get(c.id) ?? 0;
                        return (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {count === 0 ? " — needs an invigilator" : ""}
                          </option>
                        );
                      })}
                      <option value={NEW_CENTER_SENTINEL}>
                        + Accredit a new centre…
                      </option>
                    </select>
                  </label>

                  {selectedCenterId === NEW_CENTER_SENTINEL ? (
                    <div className="flex flex-col gap-3 rounded-[6px] border border-[var(--line)] bg-[var(--surface-subtle)] p-3.5">
                      <p className="m-0 text-[13px] font-bold text-[var(--ink)]">
                        New accredited CBT centre
                      </p>
                      <label className="flex flex-col gap-1 text-[13px] font-semibold">
                        Centre name
                        <input
                          type="text"
                          required
                          value={newCenterName}
                          onChange={(e) => setNewCenterName(e.target.value)}
                          placeholder="Wuse CBT Centre"
                          className="h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
                        />
                      </label>
                      <label className="flex flex-col gap-1 text-[13px] font-semibold">
                        Street address
                        <input
                          type="text"
                          required
                          value={newCenterAddress}
                          onChange={(e) => setNewCenterAddress(e.target.value)}
                          placeholder="14 Aminu Kano Crescent, Wuse II"
                          className="h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
                        />
                      </label>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-[13px] font-semibold">
                          State
                          <select
                            value={newCenterState}
                            onChange={(e) => setNewCenterState(e.target.value)}
                            className="h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
                          >
                            {NIGERIA_STATES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-[13px] font-semibold">
                          Staff exit code
                          <input
                            type="text"
                            required
                            inputMode="numeric"
                            value={newCenterExitCode}
                            onChange={(e) =>
                              setNewCenterExitCode(e.target.value)
                            }
                            placeholder="6–12 digits"
                            className="font-mono-code h-11 rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[14px] font-normal text-[var(--ink)]"
                          />
                        </label>
                      </div>
                    </div>
                  ) : null}

                  <p className="m-0 text-[13px] text-[var(--ink-2)]">
                    An invigilator can only see officers booked at their own
                    centre.
                  </p>
                </>
              ) : (
                <>
                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Full name
                    <input
                      type="text"
                      required
                      value={clinicianName}
                      onChange={(e) => setClinicianName(e.target.value)}
                      placeholder="Dr Tolu Bankole"
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                    Work email
                    <input
                      type="email"
                      required
                      value={clinicianEmail}
                      onChange={(e) => setClinicianEmail(e.target.value)}
                      placeholder="tolu.bankole@alethia.ng"
                      className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[16px] font-normal text-[var(--ink)]"
                    />
                  </label>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                      Profession
                      <select
                        value={clinicianType}
                        onChange={(e) =>
                          setClinicianType(
                            e.target.value as "psychiatrist" | "psychologist"
                          )
                        }
                        className="h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
                      >
                        <option value="psychiatrist">Psychiatrist</option>
                        <option value="psychologist">
                          Clinical psychologist
                        </option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-1.5 text-[14px] font-semibold">
                      Licence no. (
                      {clinicianType === "psychiatrist" ? "MDCN" : "NACCP"})
                      <input
                        type="text"
                        required
                        value={licenseNumber}
                        onChange={(e) => setLicenseNumber(e.target.value)}
                        placeholder={
                          clinicianType === "psychiatrist"
                            ? "MDCN/R/..."
                            : "NACCP/..."
                        }
                        className="font-mono-code h-12 w-full rounded-[6px] border border-[var(--field-border)] bg-[var(--surface)] px-3 text-[15px] font-normal text-[var(--ink)]"
                      />
                    </label>
                  </div>

                  <label className="flex cursor-pointer items-start gap-2.5 text-[14px]">
                    <input
                      type="checkbox"
                      checked={licenceChecked}
                      onChange={(e) => setLicenceChecked(e.target.checked)}
                      className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--action)]"
                    />
                    <span>
                      I checked this licence against the official register
                      today.
                    </span>
                  </label>

                  <p className="m-0 text-[13px] text-[var(--ink-2)]">
                    Clinicians must set up two-step sign-in before they see any
                    case.
                  </p>
                </>
              )}

              <button
                type="submit"
                disabled={inviteMutation.isPending}
                className="inline-flex min-h-[48px] cursor-pointer items-center justify-center rounded-[6px] border-0 bg-[var(--action)] px-[18px] text-[15px] font-semibold text-white hover:bg-[var(--action-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {inviteMutation.isPending ? "Sending invite..." : "Send invite"}
              </button>
            </form>

            <p className="m-0 text-[13px] text-[var(--ink-2)]">
              They get a one-time link, valid 72 hours, to set a password. No
              one gets a password from you.
            </p>
          </aside>
        </div>
      )}

      {toastMessage ? (
        <div
          role="status"
          className="fixed bottom-8 left-1/2 z-40 flex max-w-[90vw] -translate-x-1/2 items-center gap-3 rounded-[8px] bg-[var(--ink)] px-5 py-3.5 text-[15px] text-white shadow-[0_8px_24px_rgba(0,0,0,0.2)]"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
            className="cursor-pointer border-0 bg-transparent px-1 text-[14px] font-semibold text-white/80 hover:text-white"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <ManageModal
        target={manageTarget}
        onClose={() => setManageTarget(null)}
        onUpdated={(msg) => {
          setManageTarget(null);
          setToastMessage(msg);
          void queryClient.invalidateQueries({
            queryKey: ["admin", "directory"],
          });
        }}
      />

      <RevokeCertModal
        open={revokeCertOpen}
        onClose={() => setRevokeCertOpen(false)}
        onRevoked={(msg) => {
          setRevokeCertOpen(false);
          setToastMessage(msg);
          void queryClient.invalidateQueries({ queryKey: ["admin"] });
        }}
      />
    </PortalShell>
  );
}
