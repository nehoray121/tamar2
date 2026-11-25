import { ThemeProvider } from '../features/theme/ThemeContext.jsx';
import AppDialogViewport from '../components/common/AppDialogViewport.jsx';

const AppProviders = ({ children }) => (
    <ThemeProvider>
        {children}
        <AppDialogViewport />
    </ThemeProvider>
);

export default AppProviders;
