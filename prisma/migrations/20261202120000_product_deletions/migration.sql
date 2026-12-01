-- CreateTable
CREATE TABLE "ProductDeletion" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductDeletion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProductDeletion_createdAt_idx" ON "ProductDeletion"("createdAt");

-- CreateIndex
CREATE INDEX "ProductDeletion_productId_createdAt_idx" ON "ProductDeletion"("productId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProductDeletion" ADD CONSTRAINT "ProductDeletion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductDeletion" ADD CONSTRAINT "ProductDeletion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
