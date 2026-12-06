import dbConnect from '@/lib/db';
import { getUserAccessFlags } from '@/lib/admin';
import User from '@/models/User';
import Conversation from '@/models/Conversation';
import { apiRoute, requireAdminUser } from '@/app/api/_helpers';

export const dynamic = 'force-dynamic';

export const GET = apiRoute(async (req) => {
  await requireAdminUser(req);
  await dbConnect();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search')?.trim() || '').slice(0, 100);
  const parsed = Number.parseInt(searchParams.get('page') || '1', 10);
  const page = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
  const limit = 20;
  const filter = search ? { email: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } } : {};

  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('email createdAt').lean(),
    User.countDocuments(filter),
  ]);
  const counts = await Conversation.aggregate([
    { $match: { userId: { $in: users.map((u) => u._id) } } },
    { $group: { _id: '$userId', count: { $sum: 1 } } },
  ]);
  const countMap = Object.fromEntries(counts.map((c) => [c._id.toString(), c.count]));
  return Response.json({
    users: users.map((u) => ({ ...getUserAccessFlags(u), id: u._id.toString(), email: u.email, createdAt: u.createdAt, conversationCount: countMap[u._id.toString()] || 0 })),
    total, page, totalPages: Math.ceil(total / limit),
  });
});
