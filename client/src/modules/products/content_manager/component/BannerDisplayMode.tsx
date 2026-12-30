import { DISPLAY_MODES, type ContentDisplayMode } from "../types";

interface Props {
  mode: ContentDisplayMode;
  onChange: (mode: ContentDisplayMode) => void;
  dashboard?: boolean;
  disabled?: boolean;
  label?: string;
  className: string;
}

export default function BannerDisplayMode({ mode, onChange, dashboard, disabled, label, className }: Props) {
  const sliding = mode === "carousel_2" || mode === "carousel_3";
  const grid = mode === "carousel_2" ? "grid_2" : mode === "carousel_3" ? "grid_3" : mode;
  const asCarousel = (value: ContentDisplayMode) =>
    value === "grid_2" ? "carousel_2" : value === "grid_3" ? "carousel_3" : value;
  return (
    <div className="space-y-2">
      <label className="block">
        {!label && "Display Mode"}
        <select aria-label={label} className={className} disabled={disabled} value={grid}
          onChange={event => {
            const next = event.target.value as ContentDisplayMode;
            onChange(sliding ? asCarousel(next) : next);
          }}>
          {DISPLAY_MODES.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select>
      </label>
      {dashboard && (grid === "grid_2" || grid === "grid_3") && (
        <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
          <input type="checkbox" disabled={disabled} checked={sliding} className="accent-purple-700"
            aria-label={label ? label.replace("display mode", "carousel") : "Show as carousel"}
            onChange={event => onChange(event.target.checked ? asCarousel(grid) : grid)} />
          Show as carousel
        </label>
      )}
    </div>
  );
}
