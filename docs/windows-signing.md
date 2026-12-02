# Sign the Solus Windows installer

The Release workflow uses Microsoft Artifact Signing to sign the Windows x64 app and NSIS installer. Electron Builder signs the installer before it calculates the hashes in `latest.yml` and generates the blockmap. It also puts the certificate subject in the installed app's update configuration so the updater can verify future installers.

## Set up Azure

1. In the Azure portal, register the `Microsoft.CodeSigning` resource provider and create an Artifact Signing account. The Basic plan includes 5,000 signatures per month. Billing starts when you create the account. [Azure quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) · [Azure pricing](https://azure.microsoft.com/en-us/pricing/details/artifact-signing/)
2. Submit a Public identity validation for the legal publisher. Choose **Organization** for a company or **Individual** to publish under your legal name. After Microsoft approves the request, create a **Public Trust** certificate profile for that identity. Copy the account name, its regional signing endpoint, the profile name, and the certificate's full subject as Windows displays it. [Identity validation and certificate profiles](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart)
3. Create a Microsoft Entra app registration and its service principal for the release workflow. Assign the service principal the **Artifact Signing Certificate Profile Signer** role on the certificate profile. [Azure role assignment](https://learn.microsoft.com/en-us/azure/artifact-signing/tutorial-assign-roles)

## Connect GitHub Actions

1. In the repository, open **Settings → Environments → CD**. In **Deployment branches and tags**, allow the `main` branch and the `v*` tag pattern. Restrict who can create release tags, since those tags can use the signing identity. [GitHub environment setup](https://docs.github.com/en/actions/how-tos/managing-workflow-runs-and-deployments/managing-deployments/managing-environments-for-deployment)
2. In the Entra app registration, add a federated credential for GitHub Actions. Select the **Environment** entity type and enter owner `Ashton-Sidhu`, repository `solus`, and environment `CD`. The issuer is `https://token.actions.githubusercontent.com`, the audience is `api://AzureADTokenExchange`, and the subject is `repo:Ashton-Sidhu/solus:environment:CD`. GitHub Actions exchanges its OIDC token for Azure access when the Windows job runs. [GitHub OIDC setup for Azure](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-azure)
3. Add these configuration variables to the `CD` environment.

   - `WINDOWS_SIGNING_CLIENT_ID` is the Entra app registration's **Application (client) ID**.
   - `WINDOWS_SIGNING_TENANT_ID` is its **Directory (tenant) ID**.
   - `WINDOWS_SIGNING_ENDPOINT` is the regional signing endpoint, for example `https://eus.codesigning.azure.net` for East US.
   - `WINDOWS_SIGNING_ACCOUNT` is the Artifact Signing account name.
   - `WINDOWS_SIGNING_PROFILE` is the Public Trust certificate profile name.
   - `WINDOWS_SIGNING_PUBLISHER` is the full certificate subject, including all distinguished-name fields in Windows display order. Use the exact text returned by `(Get-AuthenticodeSignature -LiteralPath $path).SignerCertificate.Subject` on a file signed with this profile. The verification job reports the actual subject if it differs.

## Verify before releasing

After the workflow is on `main`, run it with `verify_only` and `sign_windows` selected. Leave `release_tag` empty. The Windows job checks the signature, timestamp, and certificate subject on the app executable and installer. It saves the installer as the `windows-release` Actions artifact.

```sh
gh workflow run release.yml --ref main -f verify_only=true -f sign_windows=true
```

Test the installer on Windows. For the first signed release, also test an update from the current unsigned release. Future tagged releases and release retries require signing. Keep the certificate subject stable so existing installations can verify updates.
