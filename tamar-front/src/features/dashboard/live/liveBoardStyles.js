import approvedCss from './approvedBoard.css?raw';
import modeCss from './dashboardViewMode.css?raw';
import pendingCss from './pendingApprovals.css?raw';
import typographyCss from './liveTypography.css?raw';
import fontsCss from '../../../assets/fonts/fonts.css?inline';

// Preserve the approved layout dimensions independently of text. The archived
// stylesheet is shared with visual fixtures, so do not rewrite its constants.
const geometryUnits = css => css.replace(/([\d.]+)rem\b/g, 'calc($1 * var(--live-space))');
export const liveBoardCss = fontsCss + geometryUnits(approvedCss + modeCss) + typographyCss;
export const livePendingCss = fontsCss + geometryUnits(approvedCss + pendingCss + modeCss) + typographyCss;
