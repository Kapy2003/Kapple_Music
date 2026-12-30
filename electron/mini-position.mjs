// Keeps a saved window position inside a display's work area.
export function clampPosition({ x, y }, { width, height }, area) {
    return {
        x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
        y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    };
}
