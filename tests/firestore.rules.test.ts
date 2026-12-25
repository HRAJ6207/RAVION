import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  BLUEPRINT_LIMITS,
  buildAutomationFirestoreRecord,
  buildMediaAssetMetadataRecord,
  sanitizeDocumentId,
  sanitizeNoteTags,
} from '../src/services/firebaseSyncService.ts';

const rootDir = process.cwd();
const rulesContent = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'firebase-blueprint.json'), 'utf8')
);
const firebaseAppletConfig = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'firebase-applet-config.json'), 'utf8')
);
const liveMapSource = fs.readFileSync(
  path.join(rootDir, 'src/components/LiveLocationMapCard.tsx'),
  'utf8'
);
const autocompleteHookSource = fs.readFileSync(
  path.join(rootDir, 'src/hooks/usePlacesAutocomplete.ts'),
  'utf8'
);

describe('Firebase Firestore Security Rules, Blueprint Synchronicity & Google Maps Platform Compliance', () => {
  it('provisions the requested Firebase project and named Firestore database explicitly', () => {
    expect(firebaseAppletConfig.projectId).toBe('focused-starlight-1xq1s');
    expect(firebaseAppletConfig.firestoreDatabaseId).toBeTruthy();

    const firebaseInitSrc = fs.readFileSync(path.join(rootDir, 'src/firebase.ts'), 'utf8');
    expect(firebaseInitSrc).toContain('getFirestore(app, firebaseConfig.firestoreDatabaseId)');
    expect(firebaseInitSrc).toContain("getDocFromServer(doc(db, 'users', activeUid))");
    expect(firebaseInitSrc).toContain('handleFirestoreError');
    expect(firebaseInitSrc).toContain('onAuthStateChanged(auth');
    expect(firebaseInitSrc).toContain('user?.emailVerified');

    const syncServiceSrc = fs.readFileSync(
      path.join(rootDir, 'src/services/firebaseSyncService.ts'),
      'utf8'
    );
    expect(syncServiceSrc).toContain('if (!existingSnap.exists())');
  });

  it('enforces the Eight Pillars and blocks all Dirty Dozen attack vectors in firestore.rules', () => {
    // 1. rules_version = '2' & Global Default-Deny Catch-All FIRST
    expect(rulesContent).toContain("rules_version = '2';");
    const catchAllIdx = rulesContent.indexOf('match /{document=**}');
    const usersMatchIdx = rulesContent.indexOf('match /users/{userId}');
    expect(catchAllIdx).toBeGreaterThan(-1);
    expect(catchAllIdx).toBeLessThan(usersMatchIdx);
    expect(rulesContent).toContain('allow read, write: if false;');

    // 2. Verified email & email spoofing protection
    expect(rulesContent).toContain('request.auth.token.email_verified == true');
    expect(rulesContent).toContain("request.auth.token.email == 'hraj554400@gmail.com'");

    // 3. Path Variable Hardening (ID Poisoning Guard)
    expect(rulesContent).toContain(
      "id is string && id.size() >= 1 && id.size() <= 128 && id.matches('^[a-zA-Z0-9_\\\\-]+$')"
    );

    // 4. Master Gate + Pillar 7 Atomicity Guarantee (exists & existsAfter)
    expect(rulesContent).toContain('exists(/databases/$(database)/documents/users/$(userId))');
    expect(rulesContent).toContain('existsAfter(/databases/$(database)/documents/users/$(userId))');

    // 5. Validation Blueprints (hasAll + hasOnly) & Action-Based Updates (affectedKeys().hasOnly)
    expect(rulesContent).toContain('function isValidUserProfile(data, userId)');
    expect(rulesContent).toContain('function isValidPrivateInfo(data, userId)');
    expect(rulesContent).toContain('function isValidSavedPlace(data, userId)');
    expect(rulesContent).toContain('function isValidSyncedNote(data, userId)');
    expect(rulesContent).toContain('incoming().diff(existing()).affectedKeys().hasOnly(');

    // 6. Temporal Integrity & Immutability
    expect(rulesContent).toContain('incoming().createdAt == request.time');
    expect(rulesContent).toContain('incoming().updatedAt == request.time');
    expect(rulesContent).toContain('incoming().createdAt == existing().createdAt');
    expect(rulesContent).toContain('incoming().uid == existing().uid');
    expect(rulesContent).toContain('incoming().username == existing().username');
    expect(rulesContent).toContain('incoming().runCount >= existing().runCount');
    expect(rulesContent).toContain('incoming().type == existing().type');
    expect(rulesContent).toContain('incoming().providerId == existing().providerId');
    expect(rulesContent).toContain('incoming().modelOrService == existing().modelOrService');

    // 7. Terminal State Locking on archived notes & Bounded Array Guarding (all 8 indices)
    expect(rulesContent).toContain("existing().status == 'active'");
    expect(rulesContent).toContain("incoming().status == 'archived'");
    expect(rulesContent).toContain('tags is list');
    expect(rulesContent).toContain('tags.size() <= 8');
    expect(rulesContent).toContain('tags[7] is string');

    // 8. PII Isolation, Username Uniqueness Registry, Conversations & Admin Registry Lockdown
    expect(rulesContent).toContain('match /private/{docId}');
    expect(rulesContent).toContain('match /usernames/{usernameNormalized}');
    expect(rulesContent).toContain('match /conversations/{sessionId}');
    expect(rulesContent).toContain('match /turns/{turnId}');
    expect(rulesContent).toContain('match /admins/{adminUid}');
    expect(rulesContent).toContain('allow create, update, delete: if false;');
    expect(rulesContent).toContain('allow list: if false;');
    expect(rulesContent).toContain('allow update: if false;');
    expect(rulesContent).toContain('resource.data.uid == request.auth.uid');
    expect(rulesContent).not.toMatch(/allow\s+list\s*:\s*if\s+isSignedIn\(\)\s*;/);

    // 9. Empty/new session list safety: turns allow list must NOT require parent doc existence
    //    so verified owners listing `session_prod_01/turns` before first write receive `[]` cleanly,
    //    while `allow create` still enforces Pillar 1 & Pillar 7 parent atomicity.
    const turnsBlockMatch = rulesContent.match(/match\s+\/turns\/\{turnId\}\s*\{[\s\S]*?\n\s{8}\}/);
    expect(turnsBlockMatch).not.toBeNull();
    const turnsBlock = turnsBlockMatch![0];
    const turnsListLine = turnsBlock.match(/allow\s+list:[\s\S]*?;/)?.[0] ?? '';
    expect(turnsListLine).toContain('isVerifiedOwner(userId)');
    expect(turnsListLine).toContain('resource.data.uid == request.auth.uid');
    expect(turnsListLine).not.toContain('conversationExists(');
    expect(turnsListLine).not.toContain('userProfileExists(');
    expect(turnsBlock).toContain('userProfileExistsAfter(userId)');
    expect(turnsBlock).toContain('conversationExistsAfter(userId, sessionId)');
  });

  it('keeps firebase-blueprint.json limits synchronized verbatim with client sanitization and rules', () => {
    expect(blueprint.entities.UserProfile.properties.displayName.maxLength).toBe(
      BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
    );
    expect(blueprint.entities.UserProfile.properties.companionName.maxLength).toBe(
      BLUEPRINT_LIMITS.COMPANION_NAME_MAX
    );
    expect(blueprint.entities.UserPrivateInfo.properties.email.maxLength).toBe(
      BLUEPRINT_LIMITS.EMAIL_MAX
    );
    expect(blueprint.entities.SavedPlace.properties.label.maxLength).toBe(
      BLUEPRINT_LIMITS.PLACE_LABEL_MAX
    );
    expect(blueprint.entities.SyncedNote.properties.content.maxLength).toBe(
      BLUEPRINT_LIMITS.NOTE_CONTENT_MAX
    );
    expect(blueprint.entities.ConversationTurnRecord.properties.content.maxLength).toBe(
      BLUEPRINT_LIMITS.TURN_CONTENT_MAX
    );

    // Every collection declared in firebase-blueprint.json has a matching block in firestore.rules
    const blueprintPaths = Object.keys(blueprint.firestore);
    expect(blueprintPaths).toEqual(
      expect.arrayContaining([
        '/usernames/{usernameNormalized}',
        '/users/{userId}',
        '/users/{userId}/private/{docId}',
        '/users/{userId}/conversations/{sessionId}',
        '/users/{userId}/conversations/{sessionId}/turns/{turnId}',
        '/users/{userId}/savedPlaces/{placeDocId}',
        '/users/{userId}/notes/{noteId}',
        '/users/{userId}/automations/{automationId}',
        '/users/{userId}/mediaAssets/{assetId}',
        '/admins/{adminUid}',
      ])
    );

    // Rules enforce appearance preferences, automations, and base64-free mediaAssets metadata
    expect(rulesContent).toContain('function isValidAutomationWorkflow(data, userId, automationId)');
    expect(rulesContent).toContain('function isValidMediaAssetMetadata(data, userId, assetId)');
    expect(rulesContent).toContain('match /automations/{automationId}');
    expect(rulesContent).toContain('match /mediaAssets/{assetId}');
    expect(rulesContent).toContain("'themeAccent'");
    expect(rulesContent).toContain("'uiDensity'");
    expect(rulesContent).toContain("data.externalUrl.matches('^https?://.*')");

    // Blueprint limits for new entities stay synchronized verbatim with BLUEPRINT_LIMITS
    expect(blueprint.entities.AutomationWorkflow.properties.name.maxLength).toBe(
      BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX
    );
    expect(blueprint.entities.AutomationWorkflow.properties.prompt.maxLength).toBe(
      BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX
    );
    expect(blueprint.entities.MediaAssetMetadata.properties.title.maxLength).toBe(
      BLUEPRINT_LIMITS.MEDIA_TITLE_MAX
    );
    expect(blueprint.entities.MediaAssetMetadata.properties.externalUrl.maxLength).toBe(
      BLUEPRINT_LIMITS.MEDIA_EXTERNAL_URL_MAX
    );

    // Automation & Media Asset payload builders clamp fields & NEVER write base64 data: blobs to Firestore
    const sanitizedAuto = buildAutomationFirestoreRecord('user_123', {
      id: 'auto/bad id! 01',
      name: 'N'.repeat(200),
      prompt: 'P'.repeat(5000),
      schedule: 'invalid_sched',
      enabled: true,
      runCount: -5,
    });
    expect(BLUEPRINT_LIMITS.ID_PATTERN.test(sanitizedAuto.automationId)).toBe(true);
    expect(sanitizedAuto.name.length).toBe(BLUEPRINT_LIMITS.AUTOMATION_NAME_MAX);
    expect(sanitizedAuto.prompt.length).toBe(BLUEPRINT_LIMITS.AUTOMATION_PROMPT_MAX);
    expect(sanitizedAuto.schedule).toBe('manual');
    expect(sanitizedAuto.runCount).toBe(0);

    const inlineMediaRecord = buildMediaAssetMetadataRecord('user_123', {
      assetId: 'ast_img_01',
      type: 'IMAGE',
      title: 'Obsidian Horizon',
      providerId: 'google',
      modelOrService: 'imagen-4',
      status: 'READY',
      mimeType: 'image/png',
      storageLocation: 'data:image/png;base64,' + 'A'.repeat(250_000),
      dimensions: { width: 1024, height: 576, aspectRatio: '16:9' },
      metadata: { prompt: 'Obsidian cyberpunk skyline', fallbackLabel: 'Free Studio' },
    });
    expect(inlineMediaRecord.externalUrl).toBeUndefined();
    expect(inlineMediaRecord.hasLocalInlinePayload).toBe(true);
    expect(inlineMediaRecord.width).toBe(1024);
    expect(inlineMediaRecord.aspectRatio).toBe('16:9');
    expect(inlineMediaRecord.promptSummary).toBe('Obsidian cyberpunk skyline');

    const externalMediaRecord = buildMediaAssetMetadataRecord('user_123', {
      assetId: 'ast_vid_02',
      type: 'VIDEO',
      title: 'Orbital Flythrough',
      providerId: 'google',
      modelOrService: 'gemini-omni-1.1-flash',
      status: 'READY',
      storageLocation: 'https://cdn.example.com/orbital.mp4',
    });
    expect(externalMediaRecord.externalUrl).toBe('https://cdn.example.com/orbital.mp4');
    expect(externalMediaRecord.hasLocalInlinePayload).toBe(false);

    // Defensive sanitization helpers enforce ID regex & array bounds
    const poisonedId = sanitizeDocumentId('bad/id with spaces! ' + 'x'.repeat(200));
    expect(poisonedId.length).toBeLessThanOrEqual(BLUEPRINT_LIMITS.ID_MAX_LENGTH);
    expect(BLUEPRINT_LIMITS.ID_PATTERN.test(poisonedId)).toBe(true);

    const poisonedTags = sanitizeNoteTags([
      'work',
      'WORK',
      '   ',
      'a'.repeat(60),
      't3',
      't4',
      't5',
      't6',
      't7',
      't8',
      't9',
      't10',
    ]);
    expect(poisonedTags.length).toBe(8);
    expect(poisonedTags.every((t) => t.length <= BLUEPRINT_LIMITS.NOTE_TAG_MAX_LEN)).toBe(true);
  });

  it('enforces Google Maps Platform Zero-Legacy, Attribution ID Override, and Demo Quota Defense', () => {
    // Official React SDK, DEMO_MAP_ID for AdvancedMarker, and mandatory AI Studio attribution ID
    expect(liveMapSource).toContain("from '@vis.gl/react-google-maps'");
    expect(liveMapSource).toContain('mapId="DEMO_MAP_ID"');
    expect(liveMapSource).toContain("gmp_mcp_codeassist_v1_aistudio");
    expect(liveMapSource).not.toContain('gmp_git_agentskills_v1');
    expect(liveMapSource).not.toContain('google.maps.Marker(');
    expect(liveMapSource).not.toContain('DirectionsService');
    expect(liveMapSource).not.toContain('PlacesService');

    // Modern Places API (New) with session token and Tier 2 quota detection
    expect(autocompleteHookSource).toContain('fetchAutocompleteSuggestions');
    expect(autocompleteHookSource).toContain('AutocompleteSessionToken');
    expect(autocompleteHookSource).toContain('place.fetchFields');
    expect(autocompleteHookSource).toContain('gmp-quota-exceeded');
  });
});
