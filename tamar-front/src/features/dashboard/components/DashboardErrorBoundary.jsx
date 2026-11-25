import React from 'react';

export default class DashboardErrorBoundary extends React.Component {
    state = { failed: false };

    static getDerivedStateFromError() {
        return { failed: true };
    }

    componentDidCatch() {
        // Keep payloads, user identifiers and credentials out of diagnostics.
        console.error('TAMAR_DASHBOARD_RENDER_ERROR');
    }

    render() {
        if (!this.state.failed) return this.props.children;
        return (
            <div dir="rtl" className="dashboard-gate-v4b">
                <section role="alert" className="dashboard-error-v4b">
                    <h2>לא ניתן להציג את לוח הבקרה</h2>
                    <p>אירעה שגיאה בתצוגה. אפשר להמשיך לעבוד דרך הניווט או לנסות שוב.</p>
                    <button type="button" className="tamar-ui-btn tamar-ui-btn--primary"
                        onClick={() => this.setState({ failed: false })}>נסה שוב</button>
                </section>
            </div>
        );
    }
}
