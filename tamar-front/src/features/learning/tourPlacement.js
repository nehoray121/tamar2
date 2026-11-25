// Position inside one of the four free rectangles around the visible target.
// On a short viewport the panel scrolls within that rectangle.
export function placePanel(target, vw, vh, preferredWidth, height) {
    const margin = 8, gap = 10;
    const width = Math.min(preferredWidth, vw - 2 * margin);
    const available = vh - 2 * margin;
    const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
    if (!target) return { left:(vw-width)/2, top:Math.max(margin,(vh-height)/2), width, maxHeight:available };
    const right = target.left + target.width, bottom = target.top + target.height;
    const x = clamp(right-width, margin, vw-width-margin);
    const y = clamp(target.top, margin, vh-Math.min(height,available)-margin);
    const below = vh - margin - bottom - gap, above = target.top - gap - margin;
    const options = [
        { left:target.left-gap-width, top:y, width, maxHeight:available },
        { left:right+gap, top:y, width, maxHeight:available },
        { left:x, top:bottom+gap, width, maxHeight:below },
        { left:x, top:Math.max(margin,target.top-gap-height), width, maxHeight:above }
    ];
    const fits = p => p.left >= margin && p.left+p.width <= vw-margin+0.01 && p.maxHeight >= Math.min(height,available);
    const placed = options.find(fits);
    if (placed) return placed;
    // If both horizontal strips are small, beside the target a narrower panel can fit.
    const leftSpace=target.left-gap-margin, rightSpace=vw-margin-right-gap;
    if (Math.max(leftSpace,rightSpace) >= Math.min(width,220)) {
        return { left:leftSpace>rightSpace?margin:right+gap, top:margin, width:Math.min(width,Math.max(leftSpace,rightSpace)), maxHeight:available };
    }
    return above > below ? { left:x, top:margin, width, maxHeight:Math.max(1,above) }
        : { left:x, top:bottom+gap, width, maxHeight:Math.max(1,below) };
}
