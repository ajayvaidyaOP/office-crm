import React from 'react';
import { Outlet } from 'react-router-dom';
import AppSidebar from './AppSidebar';
import TopBar from './TopBar';
import { useCrmEventBridge } from '../events';

export default function AppShell() {
  // One shared SSE connection for the whole session (chat + notifications).
  useCrmEventBridge();
  return (
    <div className="app">
      <AppSidebar />
      <div className="app-main">
        <TopBar />
        <main className="app-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
