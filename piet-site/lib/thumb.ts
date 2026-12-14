// Makes thumbnails in the browser, so the server never has to process images.
// The longest side becomes THUMB_MAX pixels, saved as a high-quality JPEG.
// That is sharp on screens up to about 2x the size the sphere and grid show photos at,
// while being a fraction of the original's file size.

export const THUMB_MAX = 1400
const QUALITY = 0.86

async function loadBitmap(source: Blob | string): Promise<ImageBitmap> {
  let blob: Blob
  if (typeof source === "string") {
    // Reading an image that lives on R2 needs R2 to allow it (its CORS setting).
    let res: Response
    try {
      res = await fetch(source, { mode: "cors", cache: "no-store" })
    } catch {
      throw new Error("CORS")
    }
    if (!res.ok) throw new Error(`Could not download the original (${res.status})`)
    blob = await res.blob()
  } else {
    blob = source
  }
  // "from-image" respects the camera's rotation info, so portrait photos stay upright.
  return createImageBitmap(blob, { imageOrientation: "from-image" })
}

// Shrinking in steps of half keeps fine detail (feathers, fur) crisp instead of jagged.
function downscale(bitmap: ImageBitmap, targetW: number, targetH: number): HTMLCanvasElement {
  let w = bitmap.width
  let h = bitmap.height
  let current: CanvasImageSource = bitmap
  while (w / 2 >= targetW && h / 2 >= targetH) {
    w = Math.round(w / 2)
    h = Math.round(h / 2)
    const step = document.createElement("canvas")
    step.width = w
    step.height = h
    const ctx = step.getContext("2d")
    if (!ctx) throw new Error("Canvas not available")
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(current, 0, 0, w, h)
    current = step
  }
  const out = document.createElement("canvas")
  out.width = targetW
  out.height = targetH
  const ctx = out.getContext("2d")
  if (!ctx) throw new Error("Canvas not available")
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(current, 0, 0, targetW, targetH)
  return out
}

export async function makeThumbnail(source: Blob | string): Promise<Blob> {
  const bitmap = await loadBitmap(source)
  try {
    const scale = Math.min(1, THUMB_MAX / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = downscale(bitmap, w, h)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY))
    if (!blob) throw new Error("Could not create the JPEG")
    return blob
  } finally {
    bitmap.close()
  }
}

// Uploads a finished thumbnail to R2 through the same route the normal uploads use.
// Returns the public address of the thumbnail.
export async function uploadThumbnail(blob: Blob, originalName: string): Promise<string> {
  const base = originalName.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 80)
  const res = await fetch("/api/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: `thumb_${base}.jpg`, contentType: "image/jpeg" }),
  })
  if (!res.ok) throw new Error(`Could not get an upload link (${res.status})`)
  const { signedUrl, publicUrl } = await res.json()
  const put = await fetch(signedUrl, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: blob })
  if (!put.ok) throw new Error(`Thumbnail upload failed (${put.status})`)
  return publicUrl as string
}
