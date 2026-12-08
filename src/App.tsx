import React from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LayoutShell } from './components/LayoutShell';
import { AgentSuiteView } from './components/views/AgentSuiteView';
import { AlgorithmInsightsView } from './components/views/AlgorithmInsightsView';
import { BestTimeView } from './components/views/BestTimeView';
import { CompetitorAnalysisView } from './components/views/CompetitorAnalysisView';
import { ConnectInstagramView } from './components/views/ConnectInstagramView';
import { ContentCalendarView } from './components/views/ContentCalendarView';
import { FacelessShortsView } from './components/views/FacelessShortsView';
import { GrowthAssistantView } from './components/views/GrowthAssistantView';
import { OverviewView } from './components/views/OverviewView';
import { SettingsView } from './components/views/SettingsView';
import { TrendResearchView } from './components/views/TrendResearchView';
import { VideoStudioView } from './components/views/VideoStudioView';
import { useWorkspace, WorkspaceProvider } from './context/WorkspaceContext';

function WorkspaceRouter() {
  const { activeSection } = useWorkspace();

  switch (activeSection) {
    case 'overview':
      return <OverviewView />;
    case 'connect':
      return <ConnectInstagramView />;
    case 'studio':
      return <VideoStudioView />;
    case 'faceless':
      return <FacelessShortsView />;
    case 'agents':
      return <AgentSuiteView />;
    case 'trends':
      return <TrendResearchView />;
    case 'algorithm':
      return <AlgorithmInsightsView />;
    case 'best-time':
      return <BestTimeView />;
    case 'calendar':
      return <ContentCalendarView />;
    case 'competitors':
      return <CompetitorAnalysisView />;
    case 'assistant':
      return <GrowthAssistantView />;
    case 'settings':
      return <SettingsView />;
    default:
      return <OverviewView />;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceProvider>
        <LayoutShell>
          <WorkspaceRouter />
        </LayoutShell>
      </WorkspaceProvider>
    </ErrorBoundary>
  );
}
