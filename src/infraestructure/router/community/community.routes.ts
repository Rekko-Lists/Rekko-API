import { Router } from 'express';
import {
    communityLeaderboard,
    createCommunity,
    createCommunityPost,
    createLink,
    createTag,
    deleteCommunity,
    deleteCommunityPost,
    deleteLink,
    deleteTag,
    getCommunity,
    getCommunityPosts,
    getMembers,
    joinCommunity,
    kickMember,
    leaveCommunity,
    listCommunities,
    myCommunities,
    reorderTags,
    readChat,
    sendChatMessage,
    deleteChatMessage,
    setMemberTags,
    setMyAlias,
    updateCommunity,
    updateLink,
    updateTag,
    removeBackground,
    removeBanner,
    removeIcon,
    uploadBackground,
    uploadBanner,
    uploadIcon
} from '../../../controllers/community/community.controller';
import { reportCommunity } from '../../../controllers/moderation/moderation.controller';
import {
    connectCommunityDiscord,
    createWatchParty,
    disconnectCommunityDiscord,
    followAnime,
    getCommunityDiscord,
    getDiscordChannels,
    setDiscordChannel,
    unfollowAnime
} from '../../../controllers/discord/discord.controller';
import {
    authMiddleware,
    optionalAuthMiddleware
} from '../../../middlewares/auth.middleware';
import { emailVerifyMiddleware } from '../../../middlewares/emailVerify.middleware';
import { parseQueryOptions } from '../../../middlewares/queryOptions.middleware';
import {
    uploadMiddleware,
    validateImageType
} from '../../../middlewares/upload.middleware';

const router = Router();

router
    .route('/')
    .get(listCommunities)
    // Crear una comunidad es contenido publico: email verificado.
    .post(authMiddleware, emailVerifyMiddleware, createCommunity);

router.route('/leaderboard').get(communityLeaderboard);
router.route('/mine').get(authMiddleware, myCommunities);

router
    .route('/:slug')
    .get(optionalAuthMiddleware, getCommunity)
    .patch(authMiddleware, updateCommunity)
    .delete(authMiddleware, deleteCommunity);

router
    .route('/:slug/icon')
    .post(authMiddleware, uploadMiddleware.single('image'), uploadIcon)
    .delete(authMiddleware, removeIcon);
router
    .route('/:slug/banner')
    .post(authMiddleware, uploadMiddleware.single('image'), uploadBanner)
    .delete(authMiddleware, removeBanner);
router
    .route('/:slug/background')
    .post(
        authMiddleware,
        uploadMiddleware.single('image'),
        uploadBackground
    )
    .delete(authMiddleware, removeBackground);

router
    .route('/:slug/join')
    .post(authMiddleware, joinCommunity)
    .delete(authMiddleware, leaveCommunity);

router.route('/:slug/me').patch(authMiddleware, setMyAlias);

router.route('/:slug/members').get(getMembers);
router
    .route('/:slug/members/:username')
    .delete(authMiddleware, kickMember);
router.route('/:slug/tags/order').put(authMiddleware, reorderTags);
router
    .route('/:slug/members/:username/tags')
    .put(authMiddleware, setMemberTags);

router.route('/:slug/report').post(authMiddleware, reportCommunity);
router.route('/:slug/links').post(authMiddleware, createLink);
router
    .route('/:slug/links/:linkId')
    .patch(authMiddleware, updateLink)
    .delete(authMiddleware, deleteLink);

router.route('/:slug/tags').post(authMiddleware, createTag);
router
    .route('/:slug/tags/:tagId')
    .patch(authMiddleware, updateTag)
    .delete(authMiddleware, deleteTag);

router
    .route('/:slug/posts')
    .get(optionalAuthMiddleware, parseQueryOptions, getCommunityPosts)
    .post(
        authMiddleware,
        emailVerifyMiddleware,
        uploadMiddleware.single('postImage'),
        validateImageType('postImage'),
        createCommunityPost
    );
router
    .route('/:slug/posts/:postId')
    .delete(authMiddleware, deleteCommunityPost);

// Chat general: solo miembros. Publicar pide email verificado, como un post.
router
    .route('/:slug/chat')
    .get(authMiddleware, readChat)
    .post(authMiddleware, emailVerifyMiddleware, sendChatMessage);
router
    .route('/:slug/chat/:messageId')
    .delete(authMiddleware, deleteChatMessage);

// Discord: bot del servidor, canal, animes seguidos y watch parties.
router
    .route('/:slug/discord')
    .get(authMiddleware, getCommunityDiscord)
    .post(authMiddleware, connectCommunityDiscord)
    .delete(authMiddleware, disconnectCommunityDiscord);
router
    .route('/:slug/discord/channels')
    .get(authMiddleware, getDiscordChannels);
router
    .route('/:slug/discord/channel')
    .put(authMiddleware, setDiscordChannel);
router.route('/:slug/discord/animes').post(authMiddleware, followAnime);
router
    .route('/:slug/discord/animes/:malId')
    .delete(authMiddleware, unfollowAnime);
router
    .route('/:slug/watch-parties')
    .post(authMiddleware, createWatchParty);

export default router;
