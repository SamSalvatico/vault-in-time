export function copyApplication(
  sourceRoot: string,
  destinationRoot: string,
  options?: { oauthConfigurationPath?: string; oauthConfigurationJson?: string },
): Promise<string>;
