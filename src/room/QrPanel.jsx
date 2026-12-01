// QR-код со ссылкой на разговор: собеседник наводит камеру — и входит.
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

export function joinLink(token) {
  return `${window.location.origin}${import.meta.env.BASE_URL}?join=${encodeURIComponent(token)}`;
}

export default function QrPanel({ t, token, code, onClose }) {
  const [img, setImg] = useState('');
  const [copied, setCopied] = useState(false);
  const link = joinLink(token);

  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 280, errorCorrectionLevel: 'M' }).then(setImg).catch(() => setImg(''));
  }, [link]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch { /* нет доступа к буферу — не страшно */ }
  };

  return (
    <div className="sheet" role="dialog" onClick={onClose}>
      <div className="sheet__body" onClick={(e) => e.stopPropagation()}>
        <h2 className="subtitle">{t('invite')}</h2>
        {img && <img className="qr" src={img} alt="QR" />}
        {code && (
          <div className="joincode">
            <span className="muted small">{t('codeLabel')}</span>
            <strong>{code.slice(0, 3)} {code.slice(3)}</strong>
          </div>
        )}
        <p className="muted small">{t('inviteHint')}</p>
        <button className="btn btn--block" onClick={copy}>{copied ? t('linkCopied') : t('copyLink')}</button>
        <button className="btn btn--primary btn--block" onClick={onClose}>OK</button>
      </div>
    </div>
  );
}
