-- DropForeignKey
ALTER TABLE "PlaybackEvent" DROP CONSTRAINT "PlaybackEvent_campaignId_fkey";

-- AlterTable
ALTER TABLE "PlaybackEvent" ALTER COLUMN "campaignId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "PlaybackEvent" ADD CONSTRAINT "PlaybackEvent_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
