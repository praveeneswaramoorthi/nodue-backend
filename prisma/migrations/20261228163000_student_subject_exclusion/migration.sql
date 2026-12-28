-- CreateTable
CREATE TABLE "StudentSubjectExclusion" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "reason" TEXT,
    "excludedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentSubjectExclusion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StudentSubjectExclusion_studentId_idx" ON "StudentSubjectExclusion"("studentId");

-- CreateIndex
CREATE INDEX "StudentSubjectExclusion_subjectId_idx" ON "StudentSubjectExclusion"("subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "StudentSubjectExclusion_studentId_subjectId_key" ON "StudentSubjectExclusion"("studentId", "subjectId");

-- AddForeignKey
ALTER TABLE "StudentSubjectExclusion" ADD CONSTRAINT "StudentSubjectExclusion_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentSubjectExclusion" ADD CONSTRAINT "StudentSubjectExclusion_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
