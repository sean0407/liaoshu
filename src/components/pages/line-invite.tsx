import type { FanText } from "@/i18n/fan";
import type { LineInvite } from "@/lib/pages/line-entry";

/** 打開 LINE 的按鈕；LINE 電腦版打不開這種連結，所以電腦改顯示 QR Code */
export function LineInviteCard({ invite, text }: { invite: LineInvite; text: FanText }) {
  return (
    <div className="fan-line">
      <a href={invite.url} className="fan-button fan-line-open">
        {text.line.open}
      </a>
      <div className="fan-line-qr">
        {/* eslint-disable-next-line @next/next/no-img-element -- 伺服器產生的 SVG，不需要圖片最佳化 */}
        <img src={`data:image/svg+xml,${encodeURIComponent(invite.qr)}`} alt={text.line.qrAlt} width={176} height={176} />
        <p>{text.line.scan}</p>
      </div>
      <p className="fan-soft">
        {text.line.manual(invite.id)}
        <strong className="fan-code">{invite.code}</strong>
      </p>
    </div>
  );
}
