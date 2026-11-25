import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import LiveBoard from '/src/features/dashboard/live/LiveBoard.jsx';
function Harness() {
    const [props, setProps] = useState({});
    window.setBoardProps = setProps;
    return <LiveBoard {...props} extraControls={<><button id="bn">+ הדמיית פנייה חדשה</button><button id="bo">יצירת ניתוק</button></>} />;
}
createRoot(document.getElementById('root')).render(<Harness />);
