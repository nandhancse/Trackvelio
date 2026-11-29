import jsQR from 'jsqr'
import { codeFromTeacherLink } from './pairing'

export async function scanPairingQr(file: File): Promise<string | null> {
  const image = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const context = canvas.getContext('2d')
    if (!context) return null
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height)
    const result = jsQR(data, width, height)
    return result ? codeFromTeacherLink(result.data) : null
  } finally {
    image.close()
  }
}
