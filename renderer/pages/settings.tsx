import React, { useState, useEffect } from "react";
import Head from "next/head";
import { useRouter } from "next/router";
import { useStore } from "../store/useStore";
import {
  AccountSection,
  ClaudeSection,
  CodeSourcesSection,
  DisplaysSection,
  GitHubConnectorManager,
  ZohoAppForm,
  ZohoConnectorManager,
  UpdatesSection,
} from "../components/settings";
import { AppShell, Section } from "../components/layout";
import { Avatar } from "../components/ui/Avatar";
import { useFeatureFlags } from "../hooks/useFeatureFlags";

type Tab = "account" | "connectors" | "code" | "general";

export default function SettingsPage() {
  const router = useRouter();
  const { user: storeUser } = useStore();
  const { zoho: zohoAvailable, agents: agentsAvailable } = useFeatureFlags();
  const [activeTab, setActiveTab] = useState<Tab>("account");

  useEffect(() => {
    const tab = router.query.tab as string | undefined;
    const tabs = ["account", "connectors", "general"];
    if (agentsAvailable) tabs.push("code");
    if (tab && tabs.includes(tab)) {
      setActiveTab(tab as Tab);
    }
  }, [router.query.tab, agentsAvailable]);

  const NAV: { id: Tab; label: string; icon: React.ReactNode }[] = [
    {
      id: "account",
      label: "Account",
      icon: (
        <svg
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
          />
        </svg>
      ),
    },
    {
      id: "connectors",
      label: "Connectors",
      icon: (
        <svg
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
          />
        </svg>
      ),
    },
    ...(agentsAvailable
      ? [
          {
            id: "code" as const,
            label: "Code sources",
            icon: (
              <svg
                className="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
                />
              </svg>
            ),
          },
        ]
      : []),
    {
      id: "general",
      label: "General",
      icon: (
        <svg
          className="w-4 h-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
          />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
          />
        </svg>
      ),
    },
  ];

  const TAB_TITLES: Record<Tab, { title: string; description: string }> = {
    account: {
      title: "Account",
      description: "Your profile and workspaces.",
    },
    connectors: {
      title: "Connectors",
      description: "Sync snaps to external tools.",
    },
    code: {
      title: "Code sources",
      description: "The code this workspace's snaps are about.",
    },
    general: {
      title: "General",
      description: "App updates and capture devices.",
    },
  };

  return (
    <>
      <Head>
        <title>Settings – SnapFlow</title>
      </Head>

      <AppShell>
        <div className="flex h-full">
          {/* Sidebar */}
          <aside className="w-56 flex-shrink-0 border-r border-gray-800 flex flex-col overflow-y-auto bg-gray-950">
            {/* Back to Home */}
            <div className="p-2 border-b border-gray-800">
              <button
                onClick={() => router.push("/home")}
                className="w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-sm font-medium text-gray-400 hover:text-gray-100 hover:bg-gray-900 transition-colors"
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M10 19l-7-7m0 0l7-7m-7 7h18"
                  />
                </svg>
                Back to home
              </button>
            </div>

            {storeUser && (
              <div className="px-3 py-3 border-b border-gray-800">
                <div className="flex items-center gap-2.5">
                  <Avatar
                    src={(storeUser as any).avatarUrl}
                    name={storeUser.name}
                    email={storeUser.email}
                    size={32}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-100 truncate">
                      {storeUser.name}
                    </p>
                    <p className="text-xs text-gray-500 truncate">
                      {storeUser.email}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <nav className="flex-1 p-2 space-y-0.5">
              {NAV.map(({ id, label, icon }) => (
                <button
                  key={id}
                  onClick={() => setActiveTab(id)}
                  className={`w-full flex items-center gap-2 px-2.5 h-8 rounded-md text-sm font-medium transition-colors text-left ${
                    activeTab === id
                      ? "bg-gray-800 text-gray-50"
                      : "text-gray-400 hover:text-gray-100 hover:bg-gray-900"
                  }`}
                >
                  <span
                    className={
                      activeTab === id ? "text-blue-400" : "text-gray-500"
                    }
                  >
                    {icon}
                  </span>
                  {label}
                </button>
              ))}
            </nav>
          </aside>

          {/* Content */}
          <div className="flex-1 overflow-y-auto [scrollbar-gutter:stable]">
            <div className="max-w-4xl mx-auto px-6 py-5">
              <header className="mb-5">
                <h1 className="text-display">{TAB_TITLES[activeTab].title}</h1>
                <p className="text-muted mt-1">
                  {TAB_TITLES[activeTab].description}
                </p>
              </header>

              <div className="space-y-4">
                {activeTab === "account" && <AccountSection />}

                {activeTab === "connectors" && (
                  <>
                    <Section
                      title="GitHub"
                      description="Sync snaps as issues to a repository."
                    >
                      <GitHubConnectorManager />
                    </Section>
                    <Section
                      title="Zoho Projects"
                      description="Sync snaps as tasks to a Zoho project."
                    >
                      {zohoAvailable ? (
                        <ZohoConnectorManager />
                      ) : (
                        <ZohoAppForm />
                      )}
                    </Section>
                  </>
                )}

                {activeTab === "code" && agentsAvailable && (
                  <CodeSourcesSection />
                )}

                {activeTab === "general" && (
                  <>
                    <UpdatesSection />
                    <DisplaysSection />
                    {agentsAvailable && (
                      <Section
                        title="Claude Code"
                        description="SnapFlow uses the Claude Code installed on this computer. It never sees your Claude sign-in."
                      >
                        <ClaudeSection />
                      </Section>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </AppShell>
    </>
  );
}
