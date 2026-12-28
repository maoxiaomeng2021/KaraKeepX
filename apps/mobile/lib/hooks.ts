import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

import useAppSettings from "./settings";
import { buildApiHeaders } from "./utils";

interface AssetSource {
  uri: string;
  headers: Record<string, string>;
}

export function useAssetUrl(assetId: string): AssetSource {
  const { settings } = useAppSettings();
  return {
    uri: `${settings.address}/api/assets/${assetId}`,
    headers: buildApiHeaders(settings.apiKey, settings.customHeaders),
  };
}

interface SignedAssetUrlResponse {
  assetId: string;
  signedUrl: string;
  expiresAt: string;
}

/**
 * Returns a short-lived public URL for an asset. WebViews/HTML5 media players
 * cannot attach the mobile API headers to subresource requests, so media
 * previews use the server's signed public asset URL instead.
 */
export function useSignedAssetUrl(assetId: string | null | undefined) {
  const { settings } = useAppSettings();
  return useQuery({
    queryKey: ["signedAssetUrl", settings.address, assetId],
    queryFn: async () => {
      const response = await fetch(
        `${settings.address.replace(/\/+$/, "")}/api/v1/assets/${assetId}/signed-url`,
        {
          headers: buildApiHeaders(settings.apiKey, settings.customHeaders),
        },
      );
      if (!response.ok) {
        throw new Error(`Failed to sign asset URL: HTTP ${response.status}`);
      }
      const data = (await response.json()) as SignedAssetUrlResponse;
      if (!data.signedUrl) {
        throw new Error("Asset signed URL missing");
      }
      return data.signedUrl;
    },
    enabled: Boolean(settings.address && assetId),
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
}

export function useServerVersion() {
  const { settings } = useAppSettings();

  return useQuery({
    queryKey: ["serverVersion", settings.address],
    queryFn: async () => {
      const response = await fetch(`${settings.address}/api/version`, {
        headers: buildApiHeaders(settings.apiKey, settings.customHeaders),
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch server version: ${response.status}`);
      }

      const data = await response.json();
      return data.version as string;
    },
    enabled: !!settings.address,
    staleTime: 1000 * 60 * 5, // Cache for 5 minutes
  });
}

/**
 * Hook to determine the appropriate archived filter value based on user settings.
 * Returns `false` to hide archived bookmarks, or `undefined` to show all bookmarks.
 */
export function useArchiveFilter(): {
  archived: false | undefined;
  isLoading: boolean;
} {
  const api = useTRPC();
  const { data: userSettings, isLoading } = useQuery(
    api.users.settings.queryOptions(),
  );
  return {
    archived:
      userSettings?.archiveDisplayBehaviour === "show" ? undefined : false,
    isLoading,
  };
}
