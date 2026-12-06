import { prisma } from '../database/prisma.client';
import { RekkapService } from '../../services/rekkap/rekkap.service';
import { CommunityService } from '../../services/community/community.service';
import { DiscordService } from '../../services/discord/discord.service';
import { ModerationService } from '../../services/moderation/moderation.service';
import { CommunityChatService } from '../../services/community/communityChat.service';
import { SanctionService } from '../../services/moderation/sanction.service';

// ===== REPOSITORIES =====
import { AnimePrismaRepository } from '../persistence/prisma/anime/Anime.prisma.repository';
import { AnimeRelationPrismaRepository } from '../persistence/prisma/anime/AnimeRelation.prisma.repository';
import { UserPrismaRepository } from '../persistence/prisma/user/User.prisma.repository';
import { EmailAuthPrismaRepository } from '../persistence/prisma/user/EmailAuth.prisma.repository';
import { PasswordAuthPrismaRepository } from '../persistence/prisma/user/PasswordAuth.prisma.repository';
import { RefreshTokenPrismaRepository } from '../persistence/prisma/user/RefreshToken.prisma.repository';
import { OAuthPrismaRepository } from '../persistence/prisma/user/OAuth.prisma.repository';
import { PostPrismaRepository } from '../persistence/prisma/publication/Post.prisma.repository';
import { LikePrismaRepository } from '../persistence/prisma/publication/Like.prisma.repository';
import { CommentPrismaRepository } from '../persistence/prisma/publication/Comment.prisma.repository';
import { UserRateAnimePrismaRepository } from '../persistence/prisma/anime/UserRateAnime.prisma.repository';
import { UserWatchAnimePrismaRepository } from '../persistence/prisma/anime/UserWatchAnime.prisma.repository';
import { ChallengePrismaRepository } from '../persistence/prisma/challenge/Challenge.prisma.repository';
import { DayPrismaRepository } from '../persistence/prisma/challenge/Day.prisma.repository';
import { NewsPrismaRepository } from '../persistence/prisma/news/News.prisma.repository';

// ===== EXTERNAL SERVICES (Mailer, Storage) =====
import { EmailHandler } from '../services/mailer/nodemailer.service';
import { CloudinaryHandler } from '../services/storage/cloudinary.service';
import {
    BucketHandler,
    isBucketEnabled
} from '../services/storage/bucket.service';
import { ChallengeUploadHandler } from '../services/storage/challengeUpload.handler';
import { ChallengeDataEnricher } from '../services/challenge/challengeData.enricher';
import { ChallengeRequestParser } from '../services/challenge/challengeRequest.parser';
import { MalService as MalApiService } from '../services/mal/mal.service';

// ===== DOMAIN SERVICES =====
import { MalService } from '../../services/anime/mal.service';
import { AnimeService } from '../../services/anime/anime.service';
import { RateService } from '../../services/anime/rate.service';
import { WatchService } from '../../services/anime/watch.service';
import { ImportService } from '../../services/anime/import.service';
import { SearchService } from '../../services/search/search.service';
import { UserService } from '../../services/user/user.service';
import { EmailAuthService } from '../../services/user/emailAuth.service';
import { PasswordAuthService } from '../../services/user/passwordAuth.service';
import { RefreshTokenService } from '../../services/user/refreshToken.service';
import { OAuthService } from '../../services/user/oauth.service';
import { UploadService } from '../../services/user/upload.service';
import { PostService } from '../../services/publication/post.service';
import { LikeService } from '../../services/publication/like.service';
import { CommentService } from '../../services/publication/comment.service';
import { RecommendationsService } from '../../services/anime/recommendations.service';
import { ChallengeService } from '../../services/challenge/challenge.service';
import { NewsService } from '../../services/news/news.service';

// ===== REPOSITORIES INITIALIZATION =====
const animeRepository = new AnimePrismaRepository(prisma);
const animeRelationRepository =
    new AnimeRelationPrismaRepository(prisma);
const userRepository = new UserPrismaRepository(prisma);
const emailAuthRepository = new EmailAuthPrismaRepository(
    prisma
);
const passwordAuthRepository = new PasswordAuthPrismaRepository(
    prisma
);
const refreshTokenRepository = new RefreshTokenPrismaRepository(
    prisma
);
const oauthRepository = new OAuthPrismaRepository(prisma);
const postRepository = new PostPrismaRepository(prisma);
const likeRepository = new LikePrismaRepository(prisma);
const commentRepository = new CommentPrismaRepository(prisma);
const userRateAnimeRepository =
    new UserRateAnimePrismaRepository(prisma);
const userWatchAnimeRepository =
    new UserWatchAnimePrismaRepository(prisma);
const dayRepository = new DayPrismaRepository(prisma);
const challengeRepository = new ChallengePrismaRepository(
    prisma
);
const newsRepository = new NewsPrismaRepository(prisma);

// ===== EXTERNAL SERVICES INITIALIZATION =====
const emailHandler = new EmailHandler();
// Con un bucket configurado las subidas van ahi; si no, a Cloudinary.
const cloudinaryHandler: CloudinaryHandler = isBucketEnabled()
    ? new BucketHandler()
    : new CloudinaryHandler();
const challengeUploadHandler = new ChallengeUploadHandler(
    cloudinaryHandler
);
const challengeDataEnricher = new ChallengeDataEnricher(
    challengeUploadHandler
);
const challengeRequestParser = new ChallengeRequestParser();

// ===== MAL API SERVICE (Anime from MyAnimeList) =====
const malAuthService = new MalApiService();
const malService = new MalService(malAuthService);

// ===== ANIME SERVICES =====
const animeService = new AnimeService(
    animeRepository,
    malService,
    animeRelationRepository,
    likeRepository,
    userRateAnimeRepository,
    userWatchAnimeRepository
);
const rateService = new RateService(
    userRateAnimeRepository,
    animeRepository,
    animeService
);
const watchService = new WatchService(
    userWatchAnimeRepository,
    animeRepository,
    animeService
);
const importService = new ImportService(
    watchService,
    rateService
);
const searchService = new SearchService(
    animeRepository,
    userRepository,
    postRepository,
    malService
);

// ===== USER SERVICES =====
const userService = new UserService(userRepository);
const emailAuthService = new EmailAuthService(
    userRepository,
    emailAuthRepository,
    emailHandler
);
const passwordAuthService = new PasswordAuthService(
    userRepository,
    passwordAuthRepository,
    emailHandler
);
const refreshTokenService = new RefreshTokenService(
    userRepository,
    refreshTokenRepository
);
const oauthService = new OAuthService(
    userRepository,
    emailAuthRepository,
    oauthRepository,
    emailAuthService
);
const uploadService = new UploadService(
    userService,
    cloudinaryHandler
);
const likeService = new LikeService(
    likeRepository,
    postRepository,
    commentRepository,
    animeRepository
);
const postService = new PostService(
    postRepository,
    commentRepository,
    cloudinaryHandler,
    likeService,
    (malId) => animeService.getAnimeByMalId(malId)
);

const commentService = new CommentService(
    commentRepository,
    postRepository,
    likeService
);

const recommendationsService = new RecommendationsService(
    animeRepository
);

const challengeService = new ChallengeService(
    challengeRepository,
    dayRepository,
    animeService
);

const newsService = new NewsService(newsRepository);

// ===== CONTAINER EXPORT =====
const rekkapService = new RekkapService();
const communityService = new CommunityService(cloudinaryHandler);
const moderationService = new ModerationService();

export const container = {
    repositories: {
        anime: animeRepository,
        animeRelation: animeRelationRepository,
        user: userRepository,
        emailAuth: emailAuthRepository,
        passwordAuth: passwordAuthRepository,
        refreshToken: refreshTokenRepository,
        oauth: oauthRepository,
        post: postRepository,
        userRateAnime: userRateAnimeRepository,
        userWatchAnime: userWatchAnimeRepository,
        day: dayRepository,
        challenge: challengeRepository,
        news: newsRepository
    },
    externalServices: {
        emailHandler,
        cloudinaryHandler,
        challengeUploadHandler,
        challengeDataEnricher,
        challengeRequestParser,
        malAuth: malAuthService
    },
    services: {
        anime: animeService,
        search: searchService,
        user: userService,
        emailAuth: emailAuthService,
        passwordAuth: passwordAuthService,
        refreshToken: refreshTokenService,
        oauth: oauthService,
        upload: uploadService,
        post: postService,
        comment: commentService,
        like: likeService,
        mal: malService,
        rate: rateService,
        watch: watchService,
        import: importService,
        recommendations: recommendationsService,
        challenge: challengeService,
        news: newsService,
        moderation: moderationService,
        sanction: new SanctionService(),
        communityChat: new CommunityChatService(),
        rekkap: rekkapService,
        community: communityService,
        discord: new DiscordService(watchService)
    }
} as const;

export type Container = typeof container;
