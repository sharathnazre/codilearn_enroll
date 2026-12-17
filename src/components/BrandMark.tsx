import React from 'react';
import { ShieldCheck } from 'lucide-react';
import type { ResolvedBranding } from '../utils/branding';

interface BrandMarkProps {
  branding: ResolvedBranding;
  variant: 'sidebar' | 'header' | 'login' | 'footer';
  showTagline?: boolean;
  darkSurface?: boolean;
  collapsed?: boolean;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  branding,
  variant,
  showTagline = false,
  darkSurface = false,
  collapsed = false,
  className = '',
}) => {
  const logoUrl =
    variant === 'sidebar'
      ? branding.sidebarLogoUrl
      : variant === 'login'
      ? branding.loginLogoUrl
      : variant === 'footer'
      ? branding.footerLogoUrl
      : branding.mainLogoUrl;

  const isSidebar = variant === 'sidebar';
  const isLogin = variant === 'login';

  if (isSidebar && collapsed) {
    const initials = (branding.crmName || 'CL')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'CL';

    return (
      <div className={`flex items-center justify-center ${className}`} title={branding.crmName}>
        {logoUrl ? (
          <img
            src={logoUrl}
            alt={branding.crmName}
            referrerPolicy="no-referrer"
            className="h-8 w-8 rounded-md object-contain"
          />
        ) : (
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--crm-primary)] text-xs font-bold text-white shadow-xs">
            {initials}
          </span>
        )}
      </div>
    );
  }

  // Constrain logo cleanly inside container bounds while respecting configured width/height/max bounds
  const boundMaxW = isSidebar ? Math.min(branding.logoMaxWidth, 120) : branding.logoMaxWidth;
  const boundMaxH = isSidebar ? Math.min(branding.logoMaxHeight, 36) : branding.logoMaxHeight;
  const targetW = Math.min(branding.logoWidth, boundMaxW);
  const targetH = Math.min(branding.logoHeight, boundMaxH);

  const alignClass =
    branding.logoAlignment === 'center'
      ? 'justify-center text-center'
      : branding.logoAlignment === 'right'
      ? 'flex-row-reverse justify-between text-right'
      : 'justify-start text-left';

  const imgStyle: React.CSSProperties =
    branding.logoDisplayMode === 'cover'
      ? {
          width: `${targetW}px`,
          height: `${targetH}px`,
          maxWidth: `${boundMaxW}px`,
          maxHeight: `${boundMaxH}px`,
          objectFit: 'cover',
        }
      : {
          maxWidth: `${Math.min(targetW, boundMaxW)}px`,
          maxHeight: `${Math.min(targetH, boundMaxH)}px`,
          width: 'auto',
          height: 'auto',
          objectFit: 'contain',
        };

  const titleColorClass = darkSurface ? 'text-white' : 'text-slate-900 dark:text-white';
  const taglineColorClass = darkSurface ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400';

  if (isLogin) {
    const loginAlign =
      branding.logoAlignment === 'center'
        ? 'items-center text-center'
        : branding.logoAlignment === 'right'
        ? 'items-end text-right'
        : 'items-start text-left';

    return (
      <div className={`flex flex-col gap-2 min-w-0 ${loginAlign} ${className}`}>
        {logoUrl ? (
          <img
            src={logoUrl}
            alt={branding.crmName}
            referrerPolicy="no-referrer"
            style={imgStyle}
            className="shrink-0 rounded-sm"
          />
        ) : (
          <div className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--crm-primary)]">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span className="truncate">{branding.crmName}</span>
          </div>
        )}
        {logoUrl && (
          <div className={`text-sm font-semibold tracking-tight leading-snug break-words ${titleColorClass}`}>
            {branding.crmName}
          </div>
        )}
        {showTagline && branding.tagline && (
          <div className={`text-xs leading-snug ${taglineColorClass}`}>{branding.tagline}</div>
        )}
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-2.5 min-w-0 ${alignClass} ${className}`}>
      {logoUrl && (
        <img
          src={logoUrl}
          alt={branding.crmName}
          referrerPolicy="no-referrer"
          style={imgStyle}
          className="shrink-0 rounded-sm"
        />
      )}
      <div className="min-w-0 flex-1">
        <div
          className={`truncate font-bold tracking-tight leading-tight ${
            isSidebar ? 'text-sm' : 'text-base sm:text-lg'
          } ${titleColorClass}`}
          title={branding.crmName}
        >
          {branding.crmName}
        </div>
        {showTagline && branding.tagline && (
          <div className={`truncate text-[11px] font-normal leading-tight ${taglineColorClass}`}>
            {branding.tagline}
          </div>
        )}
      </div>
    </div>
  );
};
