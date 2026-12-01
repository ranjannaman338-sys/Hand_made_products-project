import connectDB from '@/lib/mongodb';
import Product from '@/models/Product';
import { apiSuccess, apiError, handleOptions } from '@/lib/response';

export const dynamic = 'force-dynamic';

export async function OPTIONS(req) {
  return handleOptions(req);
}

export async function GET(req) {
  try {
    await connectDB();

    const [newestProducts, topRatedProducts] = await Promise.all([
      Product.find({ status: 'active' })
        .populate('categoryId', 'name slug')
        .populate('sellerId', 'name avatar')
        .populate('sellerProfileId', 'shopName slug location logo')
        .sort({ createdAt: -1 })
        .limit(4)
        .lean(),
      Product.find({ status: 'active' })
        .populate('categoryId', 'name slug')
        .populate('sellerId', 'name avatar')
        .populate('sellerProfileId', 'shopName slug location logo')
        .sort({ averageRating: -1, reviewCount: -1, createdAt: -1 })
        .limit(8)
        .lean(),
    ]);

    const seen = new Set();
    const featuredProducts = [];
    for (const prod of [...newestProducts, ...topRatedProducts]) {
      const id = prod._id.toString();
      if (!seen.has(id)) {
        seen.add(id);
        featuredProducts.push(prod);
      }
      if (featuredProducts.length >= 8) break;
    }

    return apiSuccess({ products: featuredProducts });
  } catch (error) {
    console.error('Featured products error:', error);
    return apiError(error.message || 'Failed to fetch featured products', 500);
  }
}
