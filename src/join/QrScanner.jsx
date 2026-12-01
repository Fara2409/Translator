// Сканер QR-кода камерой — прямо внутри приложения (без Safari).
// Раз в 200 мс берём кадр, уменьшаем и ищем QR библиотекой jsQR.
import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

export default function QrScanner({ t, onResult }) {
  const video = useRef(null);
  const [denied, setDenied] = useState(false);
  const done = useRef(false);

  useEffect(() => {
    let stream = null;
    let timer = null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        setDenied(true);
        return;
      }
      const v = video.current;
      if (!v) return;
      v.srcObject = stream;
      await v.play().catch(() => {});
      timer = setInterval(() => {
        if (done.current || !v.videoWidth) return;
        const w = 480;
        const h = Math.round((v.videoHeight / v.videoWidth) * w);
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(v, 0, 0, w, h);
        const found = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (found?.data) {
          done.current = true;
          onResult(found.data);
        }
      }, 200);
    })();

    return () => {
      clearInterval(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  if (denied) return <p className="form-error">{t('cameraDenied')}</p>;
  return (
    <div className="scanner">
      <video ref={video} playsInline muted />
      <p className="muted small">{t('scanHint')}</p>
    </div>
  );
}
