/** @format */
"use client";

import React from "react";
import Image from "next/image";
import tavaniLogo from "@/src/assets/images/tavanihomes_logo_1796110358822.jpg";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES = {
  sm: "h-9 w-[88px]",
  md: "h-11 w-[108px] sm:h-12 sm:w-[118px]",
  lg: "h-14 w-[138px]",
};

export default function BrandLogo({
  size = "md",
  className = "",
}: BrandLogoProps) {
  const dims = SIZE_CLASSES[size] || SIZE_CLASSES.md;

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ${dims} ${className}`}>
      <Image
        src={tavaniLogo}
        alt="TavaniHomes — Real Estate & Property Management"
        fill
        priority
        sizes="(max-width: 640px) 108px, 138px"
        referrerPolicy="no-referrer"
        className="object-contain object-center scale-[2.05] mix-blend-multiply select-none"
      />
    </span>
  );
}
