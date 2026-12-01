import { v2 as cloudinary } from 'cloudinary';
import { requireAuth } from '@/lib/permissions';
import { apiSuccess, apiError, handleOptions } from '@/lib/response';

if (
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
}

export async function OPTIONS(req) {
  return handleOptions(req);
}

export async function POST(req) {
  try {
    const { user, errorResponse } = await requireAuth(req);
    if (errorResponse) return errorResponse;

    const body = await req.json();
    const { image, imageUrl } = body;

    // Direct URL provided
    if (imageUrl && typeof imageUrl === 'string' && imageUrl.startsWith('http')) {
      return apiSuccess({
        url: imageUrl,
        provider: 'direct_url',
      });
    }

    if (!image) {
      return apiError('No image data provided for upload', 400);
    }

    // If Cloudinary credentials configured
    if (
      process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET
    ) {
      const uploadResponse = await cloudinary.uploader.upload(image, {
        folder: 'kalakart_products',
        transformation: [{ width: 1000, crop: 'limit' }],
      });

      return apiSuccess({
        url: uploadResponse.secure_url,
        provider: 'cloudinary',
      });
    }

    // Fallback when Cloudinary is not configured:
    // Persist the compressed client data URL directly so the artisan's uploaded photo is preserved.
    if (typeof image === 'string' && image.startsWith('data:image/')) {
      if (image.length > 2 * 1024 * 1024) {
        return apiError('Image is too large. Please upload an image under 1.5 MB.', 413);
      }

      return apiSuccess({
        url: image,
        provider: 'inline_data_url',
        note: 'Cloudinary credentials not configured; stored compressed inline image.',
      });
    }

    return apiError('Invalid image format', 400);
  } catch (error) {
    console.error('Image upload error:', error);
    return apiError(error.message || 'Image upload failed', 500);
  }
}
