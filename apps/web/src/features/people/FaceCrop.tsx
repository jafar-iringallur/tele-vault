import { useEffect, useState } from 'react';
import { useDrive } from '../../lib/drive/store';
import { sharpCrop } from '../../lib/faces/crops';
import { faceOf } from '../../lib/faces/store';
import { requestThumb } from '../../lib/preview';

/** A round crop of one face: cut from the thumbnail at first, swapped for a sharp one when it is ready. */
export function FaceCrop({
  fileId,
  faceID,
  className = '',
}: {
  fileId: string;
  faceID: string;
  className?: string;
}) {
  const file = useDrive((s) => s.files[fileId]);
  const [url, setUrl] = useState<string | null>(null);
  const [sharp, setSharp] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setSharp(null);
    void sharpCrop(faceID).then((u) => live && setSharp(u));
    return () => {
      live = false;
    };
  }, [faceID]);
  useEffect(() => {
    if (!file) return;
    return requestThumb(file, setUrl);
  }, [fileId, !!file]);

  const info = faceOf(faceID);
  let style: React.CSSProperties | undefined;
  if (info) {
    const { face, width: W, height: H } = info;
    const side = Math.max(face.box.width * W, face.box.height * H) * 1.7;
    const sw = side / W;
    const sh = side / H;
    const cx = face.box.x + face.box.width / 2;
    const cy = face.box.y + face.box.height / 2;
    style = {
      position: 'absolute',
      width: `${100 / sw}%`,
      height: `${100 / sh}%`,
      left: `${(-(cx - sw / 2) / sw) * 100}%`,
      top: `${(-(cy - sh / 2) / sh) * 100}%`,
      maxWidth: 'none',
    };
  }
  return (
    <div className={`relative aspect-square overflow-hidden rounded-full bg-fill ${className}`}>
      {sharp ? (
        <img
          src={sharp}
          alt=""
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : (
        url && style && <img src={url} alt="" draggable={false} style={style} />
      )}
    </div>
  );
}
