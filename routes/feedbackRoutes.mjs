import express from 'express';
import Feedback from '../models/feedback.mjs';
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import crypto from 'crypto';
import { Op } from 'sequelize';
import { sequelize } from '../config/db.mjs';
import Registration from '../models/registration.mjs';

const router = express.Router();
const categories = new Set([
  'Product idea',
  'Something is not working',
  'Love this',
  'Community experience',
]);

const presentFeedback = async (posts) => {
  const ids = [...new Set(posts.flatMap((post) => [
    post.author, ...post.replies.map((reply) => reply.author),
  ]).filter(Boolean))];
  const authors = await Registration.findAll({
    where: { _id: { [Op.in]: ids } },
    attributes: ['_id', 'name'],
  });
  const byId = new Map(authors.map((author) => [author._id, author.toJSON()]));
  const presentReply = (reply) => ({
    ...reply,
    author: byId.get(reply.author),
    authorName: byId.get(reply.author)?.name,
  });
  return posts.map((post) => ({
    ...post.toJSON(),
    author: byId.get(post.author),
    authorName: byId.get(post.author)?.name,
    replies: post.replies.map(presentReply),
  }));
};

router.get('/', authenticate, requireVerifiedMember, async (req, res) => {
  try {
    const feedback = await Feedback.findAll({ order: [['createdAt', 'DESC']] });
    return res.json(await presentFeedback(feedback));
  } catch (error) {
    console.error('Error fetching feedback:', error);
    return res.status(500).json({ message: 'Failed to fetch feedback.' });
  }
});

router.post('/', authenticate, requireVerifiedMember, async (req, res) => {
  const { title, category, content } = req.body;
  const trimmedTitle = typeof title === 'string' ? title.trim() : '';
  const trimmedContent = typeof content === 'string' ? content.trim() : '';

  if (!trimmedTitle || !trimmedContent) {
    return res.status(400).json({ message: 'Title and content are required.' });
  }
  if (!categories.has(category)) {
    return res.status(400).json({ message: 'A valid feedback category is required.' });
  }

  try {
    const feedback = await Feedback.create({
      author: req.user.id,
      title: trimmedTitle,
      category,
      content: trimmedContent,
    });
    const [presented] = await presentFeedback([feedback]);
    return res.status(201).json(presented);
  } catch (error) {
    console.error('Error creating feedback:', error);
    return res.status(500).json({ message: 'Failed to submit feedback.' });
  }
});

router.post('/:id/replies', authenticate, requireVerifiedMember, async (req, res) => {
  const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
  if (!content) {
    return res.status(400).json({ message: 'Reply content is required.' });
  }

  try {
    if (content.length > 1000) {
      return res.status(400).json({ message: 'Reply content must be at most 1000 characters.' });
    }
    const feedback = await sequelize.transaction(async (transaction) => {
      const post = await Feedback.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!post) return null;
      const now = new Date();
      post.replies = [...post.replies, {
        _id: crypto.randomBytes(12).toString('hex'),
        author: req.user.id,
        content,
        createdAt: now,
        updatedAt: now,
      }];
      await post.save({ transaction });
      return post;
    });
    if (!feedback) {
      return res.status(404).json({ message: 'Feedback post not found.' });
    }

    const [presented] = await presentFeedback([feedback]);
    const reply = presented.replies[presented.replies.length - 1];
    return res.status(201).json({ reply });
  } catch (error) {
    console.error('Error creating feedback reply:', error);
    return res.status(500).json({ message: 'Failed to submit reply.' });
  }
});

export default router;
