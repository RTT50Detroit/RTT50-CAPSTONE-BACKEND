import express from "express";
import RegistrationModel from "../models/registration.mjs";
import authenticate from '../middleware/authentication.mjs';
import requireVerifiedMember from '../middleware/requireVerifiedMember.mjs';
import { validate_route_param_id } from '../middleware/validate_request.mjs';
import { discoveryVisibility } from '../utils/discoveryVisibility.mjs';
import { inlineLegacyImage } from '../utils/memberImages.mjs';
import multer from 'multer';

const router = express.Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (['image/jpeg', 'image/png'].includes(file.mimetype)) {
            callback(null, true);
            return;
        }
        callback(new Error('Only JPG and PNG images are allowed.'));
    },
});

const getDefaultProfileImage = (gender) => {
    const normalizedGender = String(gender ?? '').trim().toLowerCase();

    if (normalizedGender.startsWith('male') || normalizedGender === 'm' || normalizedGender === 'man') {
        return '/images/male.png';
    }

    return '/images/female.png';
};

// API to get profile image by user id
router.get("/:id", authenticate, requireVerifiedMember, validate_route_param_id, async (req, res) => {
    const { id } = req.params;

    try {
        // Find the user in the database using _id
        const member = await RegistrationModel.findByPk(id);

        const visibility = await discoveryVisibility(req.user.id, [id]);
        if (!member || !visibility.has(String(id))) {
            return res.status(404).json({
                message: "Profile image not found",
            });
        }

        const profileImageUrl = await inlineLegacyImage(member.profileImage || getDefaultProfileImage(member.gender));

        // Respond with the profileImage URL
        res.json({
            profileImageUrl,
        });
    } catch (err) {
        console.error("Error fetching profile image:", err.name);
        res.status(500).json({
            message: "Something went wrong",
        });
    }
});

router.post("/:id", authenticate, upload.single("profileImage"), async (req, res) => {
    const { id } = req.params;
    const authenticatedMemberId = req.user.id || req.user._id || req.user.userId ||
        req.user.memberId || req.user.sub;
    if (!authenticatedMemberId || String(authenticatedMemberId) !== String(id)) {
        return res.status(403).json({ message: "You can only update your own profile image." });
    }

    if (!req.file) {
        return res.status(400).json({ message: "A profile image is required." });
    }

    const profileImage = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;

    try {
        const member = await RegistrationModel.findByPk(id);

        if (!member) {
            return res.status(404).json({ message: "Member not found" });
        }
        await member.update({ profileImage });

        res.json({ message: "Profile image updated", profileImageUrl: member.profileImage });
    } catch (err) {
        console.error("Error updating profile image:", err);
        res.status(500).json({ message: "Server error" });
    }
});
export default router;