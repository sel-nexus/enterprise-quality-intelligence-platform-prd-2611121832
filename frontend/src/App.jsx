import ReportsPage from "./features/reporting/ReportsPage";
import ProfilePage from "./features/profile/ProfilePage";
import { WorkspaceProvider } from "./context/WorkspaceContext";
import AdminPage from "./features/admin/AdminPage";
import CapacityPage from "./features/capacity/CapacityPage";
import DemandPage from "./features/demand/DemandPage";
import GraphPage from "./features/graph/GraphPage";
import AgentsPage from "./features/agents/AgentsPage";
import IntelligencePage from "./features/intelligence/IntelligencePage";
import ProductionPage from "./features/production/ProductionPage";
import IntegrationsPage from "./features/integrations/IntegrationsPage";
import GovernancePage from "./features/governance/GovernancePage";
import ReleasesPage from "./features/releases/ReleasesPage";
/** Own the single router and session provider for identity journeys. */
import { BrowserRouter, Routes, Route, Link } from "react-router-dom";
import { SessionProvider } from "./context/SessionContext";
import EntryPage from "./pages/EntryPage";
import LoginPage from "./features/identity/LoginPage";
import AccessRequestPage from "./features/identity/AccessRequestPage";
import ApplicationsPage from "./features/applications/ApplicationsPage";
import TestDataPage from "./features/testdata/TestDataPage";
import EnvironmentsPage from "./features/environments/EnvironmentsPage";
import SchedulingPage from "./features/scheduling/SchedulingPage";
import ExecutionPage from "./features/execution/ExecutionPage";
import SprintPage from "./features/sprint/SprintPage";
import RepositoryPage from "./features/repository/RepositoryPage";
import AssetsPage from "./features/assets/AssetsPage";
import OverviewPage from "./features/identity/OverviewPage";
import { BrandLogo } from "./components/BrandLogo";
/** Route only implemented pages and give unknown destinations a real recovery link. */
export default function App() {
  return (
    <BrowserRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <SessionProvider>
      <WorkspaceProvider>
        <a href="#main" className="skip">
          Skip to content
        </a>
        <Routes>
          <Route path="/" element={<EntryPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/access-request" element={<AccessRequestPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/bookmarks" element={<ProfilePage />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/demand" element={<DemandPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/eqe-log" element={<AdminPage />} />
          <Route path="/capacity" element={<CapacityPage />} />
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/intelligence" element={<IntelligencePage />} />
          <Route path="/production" element={<ProductionPage />} />
          <Route path="/releases" element={<ReleasesPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/governance" element={<GovernancePage />} />
          <Route path="/testdata" element={<TestDataPage />} />
          <Route path="/environments" element={<EnvironmentsPage />} />
          <Route path="/scheduling" element={<SchedulingPage />} />
          <Route path="/executions" element={<ExecutionPage />} />
          <Route path="/sprint" element={<SprintPage />} />
          <Route path="/repository" element={<RepositoryPage />} />
          <Route path="/applications" element={<ApplicationsPage />} />
          <Route path="/application-assets" element={<AssetsPage />} />
          <Route
            path="*"
            element={
              <main className="page" id="main">
                <h1>Page not found</h1>
                <Link to="/">Return to EQIP entry</Link>
              </main>
            }
          />
        </Routes>
        <footer className="footer">
          <BrandLogo />
          <p>Humana | Quality Without Compromise</p>
          <p>Humana Internal Use Only</p>
        </footer>
      </WorkspaceProvider>
      </SessionProvider>
    </BrowserRouter>
  );
}
