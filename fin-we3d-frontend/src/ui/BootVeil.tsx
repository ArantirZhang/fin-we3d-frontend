// Cover shown until the player posts onstartup. Same markup the event page
// uses, so `.veil` styling in styles.css and bms.css stays in sync.
export function BootVeil({ slow, title, kicker }: { slow: boolean; title: string; kicker: string }) {
  return (
    <div className="veil">
      <div className="veil-mark">
        <span className="veil-kicker">{kicker}</span>
        <span className="veil-title">{title}</span>
      </div>
      <div className="veil-bar" />
      <div className="veil-status">
        {slow ? "Still loading — large scene (~70 MB)" : "Preparing experience"}
      </div>
    </div>
  );
}
