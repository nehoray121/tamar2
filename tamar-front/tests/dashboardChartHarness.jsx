// Browser-only edge-case fixture; never imported by the application entry point.
import React from 'react';
import { createRoot } from 'react-dom/client';
import Chart from '../src/features/dashboard/components/UrgencyDonutChart.jsx';
const root = createRoot(document.getElementById('test-chart'));
window.renderChart = (data, type = 'pie') => root.render(<Chart data={data} chartType={type} isExpanded />);
