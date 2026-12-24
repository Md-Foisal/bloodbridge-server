import { Router } from "express";
import { AdminRoutes } from "../modules/admin/admin.route.js";
import { ChatRoutes } from "../modules/chat/chat.route.js";
import { ContactRoutes } from "../modules/contact/contact.route.js";
import { CronRoutes } from "../modules/cron/cron.route.js";
import { DonorRoutes } from "../modules/donor/donor.route.js";
import { FundingRoutes } from "../modules/funding/funding.route.js";
import { GeoRoutes } from "../modules/geo/geo.route.js";
import { NotificationRoutes } from "../modules/notification/notification.route.js";
import { RequestRoutes } from "../modules/request/request.route.js";
import { StatsRoutes } from "../modules/stats/stats.route.js";
import { StoryRoutes } from "../modules/story/story.route.js";
import { UserRoutes } from "../modules/user/user.route.js";

const router = Router();

const moduleRoutes = [
  { path: "/geo", route: GeoRoutes },
  { path: "/users", route: UserRoutes },
  { path: "/requests", route: RequestRoutes },
  { path: "/donors", route: DonorRoutes },
  { path: "/fundings", route: FundingRoutes },
  { path: "/stats", route: StatsRoutes },
  { path: "/admin", route: AdminRoutes },
  { path: "/contact", route: ContactRoutes },
  { path: "/chat", route: ChatRoutes },
  { path: "/notifications", route: NotificationRoutes },
  { path: "/cron", route: CronRoutes },
  { path: "/stories", route: StoryRoutes },
];

moduleRoutes.forEach(({ path, route }) => router.use(path, route));

export default router;
