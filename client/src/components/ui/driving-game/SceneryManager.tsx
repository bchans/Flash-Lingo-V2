// src/SceneryManager.tsx

// --- CORRECT IMPORTS for TypeScript/Three.js ---
import * as THREE from "three";
import { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RefObject } from "react";
import { FenceCreator, PerpFenceConfig } from "./FenceCreator";
import { getAssetUrl } from "@/lib/asset-utils";
// --- END CORRECT IMPORTS ---

// --- Configuration ---
const NUM_BUILDINGS = 20;
const NUM_TREES = 30; // Number of trees to place around the scene
const NUM_LIGHTPOSTS = 5; // Number of lightposts to place along the boardwalk
const PATH_OFFSET = 9.0; // Distance from road centerline to path center
const BUILDING_FOOTPRINT_Z_ESTIMATE = 5.0;
const SCENERY_LOOP_DISTANCE_BUILDINGS =
    BUILDING_FOOTPRINT_Z_ESTIMATE * NUM_BUILDINGS;
const SIDE_OFFSET_MIN = 7.5; // Balanced distance - visible but not too close to the road
const SIDE_OFFSET_RANDOM = 0.3; // Reduced from 0.5 for more consistent placement
const BUILDING_PART_HEIGHT_ESTIMATE = 2.0; // ESTIMATE - Height of one floor part - ADJUST!
const BUILDING_SCALE_FACTOR = 1.5;
const BOARDWALK_WIDTH = 4.0; // Width of the boardwalk
const BOARDWALK_OFFSET = 8.0; // Distance from road centerline to boardwalk centerline
const LIGHTPOST_OFFSET = 6.5; // Distance from road centerline to lightpost
const LIGHTPOST_SPACING = 20.0; // Distance between lightposts

// --- The journey: forest -> countryside -> suburb -> ... -> downtown -> skyline ---
// Every game starts in the forest. Each correct answer drives the player further
// along, and every stage takes more correct answers than the one before (see
// journeyForCorrectAnswers). "journey" is a stage number that keeps growing:
// at journey 2.5 half of the lots are suburb (stage 2), half are town (stage 3).
// Every roadside lot has a fixed random jitter, so lots upgrade one by one:
//   0 forest      dense woods right up to the road
//   1 countryside thinning woods, a few farmhouses
//   2 suburb      single-family homes with gardens, set back from the road
//   3 town        small townhouses and corner shops, small front yards
//   4 main street shops and offices right on the sidewalk, café parasols
//   5 midtown     mid-rise offices and towers
//   6 downtown    skyscrapers
// Past downtown there is no final stage: a skyline of towers fills in behind the
// street, getting denser with every answer but never quite complete.
// "Infill" lots sit between the original ones: woods in the forest, empty grass
// in the suburb and town, then built up from main street on.

/** Correct answers needed for the first stage; each later stage needs STAGE_COST_GROWTH× more. */
const FIRST_STAGE_COST = 2.5;
const STAGE_COST_GROWTH = 1.25;

/**
 * How far along the journey the player is after `correct` right answers.
 * Stage k is complete after FIRST_STAGE_COST × (1 + g + g² + … + g^(k-1)) answers:
 * about 2.5, 6, 10, 14, 20, 28, 38 correct answers for stages 1-7.
 */
export function journeyForCorrectAnswers(correct: number): number {
    if (correct <= 0) return 0;
    const g = STAGE_COST_GROWTH;
    return Math.log(1 + (correct * (g - 1)) / FIRST_STAGE_COST) / Math.log(g);
}

/** 0 = grass, 1 = fully paved. Paving starts in town and is complete by midtown. */
export function pavedAmountForJourney(journey: number): number {
    return Math.max(0, Math.min(1, (journey - 2.5) / 2.5));
}

type ModelDef = { url: string; scale: number; wide?: boolean };
type NatureDef = {
    trees: [number, number]; // trees on a lot (min, max)
    infillTrees: [number, number];
    scale: [number, number];
    houseChance: number; // share of (non-infill) lots that get a house instead
};
type StageDef = {
    name: string;
    models: ModelDef[];
    nature?: NatureDef; // woods instead of (most) buildings
    farSetback?: boolean; // houses sit far from the road (SUBURB_X_*)
    garden?: boolean; // trees + planter around the house
    parasols?: boolean; // café parasols on the sidewalk
    life?: "town" | "main" | "plaza"; // street furniture in front of the building
    frontYard: number; // gap between sidewalk edge and building front
};

// All buildings share one door height so they look built for the same people.
// Measured door heights (frame included) at the models' native size:
//   modular-buildings (the original houses/towers): 0.50
//   city-kit-suburban and city-kit-commercial:      0.30
const WORLD_DOOR_HEIGHT = 0.75; // = original houses (0.50 door × 1.5 scale)
const MODULAR_SCALE = WORLD_DOOR_HEIGHT / 0.5; // 1.5, unchanged
const CITY_KIT_SCALE = WORLD_DOOR_HEIGHT / 0.3; // 2.5
const SUBURBAN_SCALE = CITY_KIT_SCALE;
const COMMERCIAL_SCALE = CITY_KIT_SCALE;
const SKYSCRAPER_SCALE = CITY_KIT_SCALE;

const suburban = (f: string): ModelDef => ({
    url: getAssetUrl(`city/suburban/${f}.glb`),
    scale: SUBURBAN_SCALE,
});
const commercial = (f: string, scale = COMMERCIAL_SCALE, wide = false): ModelDef => ({
    url: getAssetUrl(`city/commercial/${f}.glb`),
    scale,
    wide,
});
const modular = (f: string): ModelDef => ({
    url: getAssetUrl(`buildings/${f}.glb`),
    scale: MODULAR_SCALE,
});

const SUBURB_HOUSES = ["c", "d", "f", "h", "k", "n", "r", "t"].map((l) =>
    suburban(`building-type-${l}`),
);

const CITY_STAGES: StageDef[] = [
    {
        name: "forest",
        models: [],
        nature: { trees: [6, 9], infillTrees: [4, 7], scale: [1.4, 2.4], houseChance: 0 },
        frontYard: 0,
    },
    {
        name: "countryside",
        // A few farmhouses with a picket fence and a path, between thinning woods
        models: SUBURB_HOUSES,
        nature: { trees: [2, 4], infillTrees: [0, 3], scale: [1.2, 2.0], houseChance: 0.4 },
        farSetback: true,
        garden: true,
        life: "town",
        frontYard: 0,
    },
    {
        name: "suburb",
        models: SUBURB_HOUSES,
        farSetback: true, // suburb keeps its original far setback (see SUBURB_X_*)
        garden: true,
        frontYard: 0,
    },
    {
        name: "town",
        models: [
            modular("building-sample-house-a"),
            modular("building-sample-house-b"),
            modular("building-sample-house-c"),
            commercial("building-c"),
            commercial("building-e"),
        ],
        life: "town", // front garden: picket fence, stone path, planter, small tree
        frontYard: 2.5,
    },
    {
        name: "main street",
        models: ["a", "b", "d", "f", "g", "h"].map((l) =>
            commercial(`building-${l}`),
        ),
        parasols: true,
        life: "main", // hedge planters, street trees, benches
        frontYard: 0.4,
    },
    {
        name: "midtown",
        models: [
            commercial("building-i"),
            commercial("building-l"),
            commercial("building-m"),
            commercial("building-k", COMMERCIAL_SCALE, true),
            commercial("building-n", COMMERCIAL_SCALE, true),
            modular("building-sample-tower-a"),
            modular("building-sample-tower-c"),
            modular("building-sample-tower-d"),
        ],
        life: "plaza", // small paved plaza with planters, benches, trees
        frontYard: 2.2,
    },
    {
        name: "downtown",
        models: ["a", "b", "c", "d", "e"].map((l) =>
            commercial(`building-skyscraper-${l}`, SKYSCRAPER_SCALE),
        ),
        life: "plaza",
        frontYard: 1.8,
    },
];
const MAX_STAGE = CITY_STAGES.length - 1; // downtown
const SUBURB_STAGE = CITY_STAGES.findIndex((s) => s.name === "suburb");
const MAIN_STREET_STAGE = CITY_STAGES.findIndex((s) => s.name === "main street");
const INFILL_MIN_STAGE = MAIN_STREET_STAGE; // infill lots are grass in the suburb and town

// --- Growing skyscrapers ---
// The commercial-kit skyscrapers are built from identical floors. Each one is cut
// at a height inside a floor (`cut`, model units) where only full-height wall
// faces cross; extra floors are added by stretching those walls and repeating the
// window details of one floor (`period` tall). Doors and windows keep their size.
const TOWER_FLOOR_SPECS: Record<string, { cut: number; period: number }> = {
    a: { cut: 1.283, period: 0.347 },
    b: { cut: 1.283, period: 0.347 },
    c: { cut: 1.4985, period: 0.3555 },
    d: { cut: 1.4985, period: 0.3555 },
    e: { cut: 1.375, period: 0.3835 },
};
const towerSpecForUrl = (url: string) => {
    const m = url.match(/building-skyscraper-(\w)\.glb$/);
    return m ? TOWER_FLOOR_SPECS[m[1]] : undefined;
};
/** Extra floors per journey stage past downtown (no final height). */
const TOWER_FLOORS_PER_STAGE = 4;
const SKYLINE_BONUS_FLOORS = 3; // the towers behind the street stand a bit taller
const TOWER_MAX_EXTRA_FLOORS = 80; // safety cap, far beyond any real game
const TOWER_GROW_MS = 700;

/**
 * Copy of a tower geometry with `floors` extra floors inserted at spec.cut.
 * Vertices above the cut move up; triangles of one floor band are repeated.
 */
function buildTallerTower(
    base: THREE.BufferGeometry,
    spec: { cut: number; period: number },
    floors: number,
): THREE.BufferGeometry {
    const { cut, period } = spec;
    const lift = floors * period;
    const names = Object.keys(base.attributes);
    const vCount = base.attributes.position.count;
    const srcIndex = base.index
        ? Array.from(base.index.array as ArrayLike<number>)
        : Array.from({ length: vCount }, (_, i) => i);

    // Triangles that lie entirely inside one floor band [cut, cut + period]
    const basePos = base.attributes.position as THREE.BufferAttribute;
    const bandTris: number[] = [];
    for (let t = 0; t < srcIndex.length; t += 3) {
        let inside = true;
        for (let k = 0; k < 3; k++) {
            const y = basePos.getY(srcIndex[t + k]);
            if (y < cut || y > cut + period) inside = false;
        }
        if (inside) bandTris.push(srcIndex[t], srcIndex[t + 1], srcIndex[t + 2]);
    }
    const bandVerts = Array.from(new Set(bandTris));
    const bandRemap = new Map(bandVerts.map((v, i) => [v, i]));

    // New attribute arrays: original vertices + one copy of the band per floor
    const total = vCount + bandVerts.length * floors;
    const out: Record<string, Float32Array> = {};
    for (const name of names) {
        const attr = base.attributes[name] as THREE.BufferAttribute;
        const arr = new Float32Array(total * attr.itemSize);
        arr.set(attr.array as ArrayLike<number>);
        for (let f = 0; f < floors; f++) {
            bandVerts.forEach((v, i) => {
                const dst = (vCount + f * bandVerts.length + i) * attr.itemSize;
                for (let c = 0; c < attr.itemSize; c++) {
                    arr[dst + c] = attr.array[v * attr.itemSize + c];
                }
                if (name === "position") arr[dst + 1] += f * period;
            });
        }
        out[name] = arr;
    }
    // Everything above the cut moves up to make room
    const p = out.position;
    for (let v = 0; v < vCount; v++) {
        if (p[v * 3 + 1] > cut) p[v * 3 + 1] += lift;
    }

    const index: number[] = srcIndex.slice();
    for (let f = 0; f < floors; f++) {
        const offset = vCount + f * bandVerts.length;
        for (const v of bandTris) index.push(offset + bandRemap.get(v)!);
    }

    const result = new THREE.BufferGeometry();
    for (const name of names) {
        const attr = base.attributes[name] as THREE.BufferAttribute;
        result.setAttribute(name, new THREE.BufferAttribute(out[name], attr.itemSize, attr.normalized));
    }
    result.setIndex(index);
    result.computeBoundingBox();
    result.computeBoundingSphere();
    return result;
}

// Skyline behind the street: starts filling in during midtown and keeps getting
// denser forever (share of skyline lots built = 1 - e^(-(journey - start) / rate))
const SKYLINE_START = 5.5;
const SKYLINE_FILL_RATE = 3;
const SKYLINE_LOTS_PER_SIDE = 5;
const SKYLINE_X_MIN = 32;
const SKYLINE_X_MAX = 44;

// Woods for the forest and countryside. Pines use the tree palette (like the
// original roadside pines); the round trees have plain material colors.
const FOREST_PINE_URLS = [
    getAssetUrl("buildings/pine.glb"),
    getAssetUrl("buildings/pine-crooked.glb"),
];
const FOREST_LEAFY_URLS = [
    getAssetUrl("buildings/tree.glb"),
    getAssetUrl("buildings/treeHigh.glb"),
    getAssetUrl("buildings/treeCrooked.glb"),
    getAssetUrl("buildings/treeHighCrooked.glb"),
];
const FOREST_TREE_URLS = [...FOREST_PINE_URLS, ...FOREST_LEAFY_URLS];
const NATURE_LOT_X = 18; // centre of a patch of woods (distance from the road centre)

// Models needed for the first frame; everything else streams in afterwards
const GARDEN_TREE_URLS = [
    getAssetUrl("city/suburban/tree-large.glb"),
    getAssetUrl("city/suburban/tree-small.glb"),
];
const GARDEN_PLANTER_URL = getAssetUrl("city/suburban/planter.glb");
const PARASOL_URLS = [
    getAssetUrl("city/commercial/detail-parasol-a.glb"),
    getAssetUrl("city/commercial/detail-parasol-b.glb"),
];
const CITY_LIGHTPOST_URL = getAssetUrl("city/graveyard/lightpost-double.glb");

// Street-life props for the stages after the suburb
const PROP = {
    picket: getAssetUrl("buildings/fence.glb"), // the white picket fence from the suburb
    bench: getAssetUrl("buildings/bench.glb"),
    streetTree: getAssetUrl("buildings/treeHighRound.glb"),
    hedgeBox: getAssetUrl("buildings/hedgeLarge.glb"), // hedge in a stone planter box
    stonePath: getAssetUrl("city/suburban/path-stones-long.glb"),
};
const PROP_URLS = Object.values(PROP);
// Props textured with the same palette as the existing fences/benches/lamps
// (the pines reference a texture file that is not shipped, so they need it too)
const TREE_PALETTE_PROPS = new Set([PROP.picket, PROP.bench, ...FOREST_PINE_URLS]);
// Props with plain material colors (exported metallic, which renders black)
const FLAT_COLOR_PROPS = new Set([PROP.streetTree, PROP.hedgeBox, ...FOREST_LEAFY_URLS]);
const TREE_PALETTE_TEXTURE_PATH = getAssetUrl("textures/colormaptree.png");

const SIDEWALK_EDGE_X = 10.5; // boardwalk outer edge (BOARDWALK_OFFSET + width/2) + margin
const SUBURB_X_MIN = 16;
const SUBURB_X_MAX = 21;
const LOTS_PER_SIDE = 10;
const GROW_DURATION_MS = 900;

// Lot instance types that belong to suburban gardens and vanish as the city grows
const GARDEN_INSTANCE_TYPES = new Set(["fence", "fence-z", "perp-x-fence", "houseRoad"]);

/** A lot reaches stage k once journey >= k - jitter, so each stage fills in gradually. */
function stageForJourney(journey: number, jitter: number): number {
    return Math.max(0, Math.min(MAX_STAGE, Math.floor(journey + jitter)));
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

// Ease-out with a small overshoot, so buildings "pop" up into place
function easeOutBack(t: number): number {
    const c1 = 1.4;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// Standard visibility distance for all assets (for consistent line of sight)
const STANDARD_VISIBILITY_DISTANCE = 600; // Use the same value as house implementation

// Road related constants to match DrivingGameScene.tsx exactly
const NUM_ROAD_SEGMENTS = 8; // Must match DrivingGameScene.tsx
const ROAD_LENGTH_UNIT = 100;
const ROAD_SEGMENT_LENGTH = ROAD_LENGTH_UNIT * 0.5; // 50 - smaller segments
const ROAD_LOOP_DISTANCE = ROAD_SEGMENT_LENGTH * NUM_ROAD_SEGMENTS; // 400
const REPOSITION_THRESHOLD_Z = 50; // Point to trigger loop, must match DrivingGameScene.tsx exactly
const SCENERY_REPOSITION_THRESHOLD_Z = 5; // Separate threshold for scenery assets
const FORWARD_SPEED = 0.15; // Must match DrivingGameScene.tsx exactly

// X-axis perpendicular fence constants
// Import fence configuration from FenceCreator to ensure consistent values
import {
    DEFAULT_PERP_FENCE_CONFIG,
    PERP_FENCE_SEGMENT_SPACING,
    PERP_FENCE_SEGMENT_COUNT,
    PERP_FENCE_SCALE,
} from "./FenceCreator";

// --- Asset Paths (Relative to /public folder) ---
const BUILDING_PALETTE_TEXTURE_PATH = getAssetUrl("textures/colormap.png");
// Full list of parts to attempt loading
const BUILDING_PART_FILES: string[] = [
    getAssetUrl("buildings/window-white-wide.glb"),
    // Samples & Steps
    getAssetUrl("buildings/building-edges-door.glb"),
    getAssetUrl("buildings/building-sample-house-a.glb"),
    getAssetUrl("buildings/building-sample-house-b.glb"),
    getAssetUrl("buildings/building-sample-house-c.glb"),
    getAssetUrl("buildings/building-sample-tower-a.glb"),
    getAssetUrl("buildings/building-sample-tower-b.glb"),
    getAssetUrl("buildings/building-sample-tower-c.glb"),
    getAssetUrl("buildings/building-sample-tower-d.glb"),
    getAssetUrl("buildings/building-steps-narrow.glb"),
    getAssetUrl("buildings/building-steps-narrow-windows.glb"),
    getAssetUrl("buildings/building-steps-narrow-windows-round.glb"),
    getAssetUrl("buildings/building-steps-wide.glb"),
];

// --- EXACT Filename Lists Based on User Rules ---
const exactGroundFloorOnlyNames: ReadonlySet<string> = new Set([]);

const exactGroundOrMiddleFloorNames: ReadonlySet<string> = new Set([]);

const exactMiddleFloorOnlyNames: ReadonlySet<string> = new Set([
    getAssetUrl("buildings/building-window-balcony.glb"),
]);

const exactRoofGable1x1Names: ReadonlySet<string> = new Set([
    getAssetUrl("buildings/roof-gable.glb"),
]);

const exactSampleBuildingNames: ReadonlySet<string> = new Set([
    getAssetUrl("buildings/building-sample-house-a.glb"),
    getAssetUrl("buildings/building-sample-house-b.glb"),
    getAssetUrl("buildings/building-sample-house-c.glb"),
    getAssetUrl("buildings/building-sample-tower-a.glb"),
    getAssetUrl("buildings/building-sample-tower-b.glb"),
    getAssetUrl("buildings/building-sample-tower-c.glb"),
    getAssetUrl("buildings/building-sample-tower-d.glb"),
]);

interface BuildingPart {
    name: string;
    scene: THREE.Group;
}
interface BuildingInstance {
    group: THREE.Object3D; // Changed from THREE.Group to THREE.Object3D to support both Groups and Meshes
    initialZ: number;
    initialX: number;
    userData?: {
        updatedForLevel?: number;
        buildingType?: string;
        [key: string]: any;
    };
}

export class SceneryManager {
    private scene: THREE.Scene | null = null;
    private totalDistanceScrolledRef: RefObject<number> | null = null;
    private progressPercentage: number = 0;
    private journey: number = 0; // stage number, grows with correct answers (no upper limit)
    private buildingPaletteTexture: THREE.Texture | null = null;
    private loadedParts: Map<string, BuildingPart> = new Map();
    private buildingInstances: BuildingInstance[] = [];
    private fenceCreator: FenceCreator | null = null;

    // --- Categorized part name arrays (populated by categorizeParts) ---
    private groundFloorPartNames: string[] = [];
    private middleFloorPartNames: string[] = []; // Combined list for random selection
    private middleFloorBalconyNames: string[] = []; // Kept separate for specific logic/chance
    private roof1x1PartNames: string[] = [];
    private sampleBuildingPartNames: string[] = [];

    private gltfLoader = new GLTFLoader();
    private textureLoader = new THREE.TextureLoader();
    private assetsLoaded = false;
    private buildingsCreated = false;
    private disposalTimeoutId: NodeJS.Timeout | null = null;

    // --- Initialization ---
    async initialize(
        scene: THREE.Scene,
        totalDistanceScrolledRef: RefObject<number>,
        initialProgress: number = 0,
        initialJourney: number = 0,
    ) {
        console.log("SceneryManager: Initializing...");
        this.scene = scene;
        this.totalDistanceScrolledRef = totalDistanceScrolledRef;
        this.progressPercentage = initialProgress;
        this.journey = Math.max(0, initialJourney);
        this.assetsLoaded = false;
        this.buildingsCreated = false;
        this.loadedParts.clear();
        this.buildingInstances = [];
        if (this.disposalTimeoutId) clearTimeout(this.disposalTimeoutId);

        this.fenceCreator = new FenceCreator(
            scene,
            this.buildingInstances,
            SCENERY_LOOP_DISTANCE_BUILDINGS,
        );

        try {
            await this.loadAssets();
            // Models for the stage the city starts in (plus garden props)
            const startStage = stageForJourney(this.journey, 0);
            await this.loadModels([
                ...FOREST_TREE_URLS,
                ...this.stageUrls(SUBURB_STAGE),
                ...this.stageUrls(startStage),
                ...GARDEN_TREE_URLS,
                GARDEN_PLANTER_URL,
            ]);
            if (this.assetsLoaded && this.loadedParts.size > 0) {
                this.categorizeParts();
                this.createInitialBuildings();
                this.createBenchesAlongRoad();
                this.createFoliageAroundBuildings();
                this.createBoardwalk();
                this.createLightposts();
                this.preloadLaterStages();
            } else {
                console.warn(
                    "SceneryManager: Initialization skipped - asset loading incomplete.",
                );
            }
        } catch (error) {
            console.error(
                "SceneryManager: Initialization failed critically.",
                error,
            );
            throw error;
        }
    }

    private async loadAssets(): Promise<void> {
        if (this.assetsLoaded) return;
        console.log("SceneryManager: Loading assets...");
        try {
            console.log(
                `SceneryManager: Attempting to load palette texture from ${BUILDING_PALETTE_TEXTURE_PATH}`,
            );
            this.buildingPaletteTexture = await this.textureLoader.loadAsync(
                BUILDING_PALETTE_TEXTURE_PATH,
            );
            this.buildingPaletteTexture.flipY = false;
            this.buildingPaletteTexture.magFilter = THREE.NearestFilter;
            this.buildingPaletteTexture.minFilter = THREE.NearestFilter;
            console.log("SceneryManager: Palette texture loaded successfully.");
        } catch (error) {
            console.error(
                `SceneryManager: WARNING - Failed to load palette texture ${BUILDING_PALETTE_TEXTURE_PATH}. Buildings may be untextured.`,
                error,
            );
            this.buildingPaletteTexture = null;
        }
        if (
            !Array.isArray(BUILDING_PART_FILES) ||
            BUILDING_PART_FILES.length === 0
        ) {
            console.error("SceneryManager: BUILDING_PART_FILES is invalid.");
            this.assetsLoaded = true;
            return;
        }
        console.log(
            `SceneryManager: Attempting to load ${BUILDING_PART_FILES.length} building parts...`,
        );

        const loadPromises: Promise<GLTF | null>[] = [];
        const sampleHouseFiles = [
            getAssetUrl("buildings/building-sample-house-a.glb"),
            getAssetUrl("buildings/building-sample-house-b.glb"),
            getAssetUrl("buildings/building-sample-house-c.glb"),
            getAssetUrl("buildings/building-sample-tower-a.glb"),
            getAssetUrl("buildings/building-sample-tower-b.glb"),
            getAssetUrl("buildings/building-sample-tower-c.glb"),
            getAssetUrl("buildings/building-sample-tower-d.glb"),
        ];

        for (const file of sampleHouseFiles) {
            const promise = this.gltfLoader.loadAsync(file).catch((err) => {
                console.error(
                    `SceneryManager: Failed to load building part ${file}`,
                    err,
                );
                return null;
            });
            loadPromises.push(promise);
        }

        const results = await Promise.all(loadPromises);
        let loadedCount = 0;
        results.forEach((gltf, index) => {
            if (gltf) {
                loadedCount++;
                if (this.buildingPaletteTexture) {
                    gltf.scene.traverse((child) => {
                        if (child instanceof THREE.Mesh && child.material) {
                            if (Array.isArray(child.material)) {
                                child.material.forEach((mat) => {
                                    if (
                                        mat instanceof
                                            THREE.MeshStandardMaterial &&
                                        !mat.map &&
                                        this.buildingPaletteTexture
                                    ) {
                                        mat.map = this.buildingPaletteTexture;
                                        mat.needsUpdate = true;
                                    }
                                });
                            } else if (
                                child.material instanceof
                                    THREE.MeshStandardMaterial &&
                                !child.material.map &&
                                this.buildingPaletteTexture
                            ) {
                                child.material.map =
                                    this.buildingPaletteTexture;
                                child.material.needsUpdate = true;
                            }
                        }
                    });
                }
                this.loadedParts.set(sampleHouseFiles[index], {
                    name: sampleHouseFiles[index],
                    scene: gltf.scene,
                });
            }
        });
        if (loadedCount === 0 && BUILDING_PART_FILES.length > 0) {
            this.assetsLoaded = false;
            console.error(
                "SceneryManager: CRITICAL - No building parts geometry loaded.",
            );
        } else {
            this.assetsLoaded = true;
        }
        console.log(
            `SceneryManager: ${loadedCount} / ${BUILDING_PART_FILES.length} building parts processed.`,
        );
    }

    private applyPaletteTexture(
        material: THREE.Material | THREE.Material[],
    ): void {
        if (!this.buildingPaletteTexture) return;
        const apply = (mat: THREE.Material) => {
            if (
                mat instanceof THREE.MeshStandardMaterial ||
                mat instanceof THREE.MeshBasicMaterial ||
                mat instanceof THREE.MeshPhysicalMaterial
            ) {
                if (!mat.map) {
                    mat.map = this.buildingPaletteTexture;
                    mat.needsUpdate = true;
                }
            }
        };
        if (Array.isArray(material)) {
            material.forEach(apply);
        } else {
            apply(material);
        }
    }

    private categorizeParts(): void {
        this.groundFloorPartNames = [];
        this.middleFloorPartNames = [];
        this.middleFloorBalconyNames = [];
        this.roof1x1PartNames = [];
        this.sampleBuildingPartNames = [];

        const loadedKeys = Array.from(this.loadedParts.keys());
        console.log(`TOWER DEBUG: Loaded keys: ${loadedKeys.join(", ")}`);

        const towerBuildingPaths = [
            getAssetUrl("buildings/building-sample-tower-a.glb"),
            getAssetUrl("buildings/building-sample-tower-b.glb"),
            getAssetUrl("buildings/building-sample-tower-c.glb"),
            getAssetUrl("buildings/building-sample-tower-d.glb"),
        ];

        console.log(`TOWER DEBUG: Looking specifically for tower models...`);
        for (const towerPath of towerBuildingPaths) {
            if (!this.loadedParts.has(towerPath)) {
                console.log(
                    `TOWER DEBUG: Tower model ${towerPath} not found in loaded parts. Attempting to load it now.`,
                );
                this.gltfLoader.load(
                    towerPath,
                    (gltf) => {
                        console.log(
                            `TOWER DEBUG: Successfully loaded tower model ${towerPath}`,
                        );
                        this.loadedParts.set(towerPath, {
                            name: towerPath,
                            scene: gltf.scene,
                        });
                        this.sampleBuildingPartNames.push(towerPath);
                    },
                    undefined,
                    (error) => {
                        console.error(
                            `TOWER DEBUG: Failed to load tower model ${towerPath}`,
                            error,
                        );
                    },
                );
            } else {
                console.log(
                    `TOWER DEBUG: Tower model ${towerPath} already loaded.`,
                );
                this.sampleBuildingPartNames.push(towerPath);
            }
        }

        for (const name of loadedKeys) {
            if (exactGroundFloorOnlyNames.has(name)) {
                this.groundFloorPartNames.push(name);
            } else if (exactGroundOrMiddleFloorNames.has(name)) {
                this.middleFloorPartNames.push(name);
            } else if (exactMiddleFloorOnlyNames.has(name)) {
                this.middleFloorBalconyNames.push(name);
                this.middleFloorPartNames.push(name);
            } else if (exactRoofGable1x1Names.has(name)) {
                this.roof1x1PartNames.push(name);
            } else if (exactSampleBuildingNames.has(name)) {
                if (!this.sampleBuildingPartNames.includes(name)) {
                    this.sampleBuildingPartNames.push(name);
                }
            }
        }

        const towerModels = this.sampleBuildingPartNames.filter((name) =>
            name.includes("tower"),
        );
        console.log(
            `Categorized parts: ${this.groundFloorPartNames.length} ground, ${this.middleFloorPartNames.length} middle (incl ${this.middleFloorBalconyNames.length} balconies), ${this.roof1x1PartNames.length} roof1x1, ${this.sampleBuildingPartNames.length} samples (including ${towerModels.length} towers).`,
        );

        console.log(
            `TOWER DEBUG: Tower models found: ${towerModels.join(", ")}`,
        );

        if (
            this.groundFloorPartNames.length === 0 ||
            this.middleFloorPartNames.length === 0 ||
            this.roof1x1PartNames.length === 0
        ) {
            console.warn(
                "SceneryManager: Missing essential parts for MODULAR assembly based on exact lists.",
            );
        }
        if (this.sampleBuildingPartNames.length === 0) {
            console.warn(
                "SceneryManager: No sample buildings loaded based on exact lists.",
            );
        }
    }

    // ------------------------------------------------------------------
    // City growth: model loading
    // ------------------------------------------------------------------

    /** Shared palette texture per asset folder, so each pack uploads one texture. */
    private packTextures: Map<string, THREE.Texture> = new Map();
    private loadingModels: Map<string, Promise<void>> = new Map();

    /** Load GLB models into loadedParts (skips ones already loaded or loading). */
    private loadModels(urls: string[]): Promise<void> {
        const jobs = urls.map((url) => {
            if (this.loadedParts.has(url)) return Promise.resolve();
            const existing = this.loadingModels.get(url);
            if (existing) return existing;

            const job = this.gltfLoader
                .loadAsync(url)
                .then((gltf) => {
                    const folder = url.slice(0, url.lastIndexOf("/"));
                    gltf.scene.traverse((child) => {
                        if (!(child instanceof THREE.Mesh)) return;
                        child.castShadow = true;
                        child.receiveShadow = true;
                        const mats = Array.isArray(child.material)
                            ? child.material
                            : [child.material];
                        mats.forEach((mat: THREE.Material) => {
                            const m = mat as THREE.MeshStandardMaterial;
                            if (FLAT_COLOR_PROPS.has(url)) {
                                m.metalness = 0;
                                m.needsUpdate = true;
                                return;
                            }
                            if (TREE_PALETTE_PROPS.has(url)) {
                                m.map = this.getTreePalette();
                                m.needsUpdate = true;
                                return;
                            }
                            if (!m.map) return;
                            const shared = this.packTextures.get(folder);
                            if (shared && shared !== m.map) {
                                m.map.dispose();
                                m.map = shared;
                                m.needsUpdate = true;
                            } else if (!shared) {
                                // Match the existing scenery, whose palette textures are
                                // loaded without a color space (lighter, softer colors)
                                m.map.colorSpace = THREE.NoColorSpace;
                                // Kenney colormaps are palettes: keep colors crisp
                                m.map.magFilter = THREE.NearestFilter;
                                m.map.minFilter = THREE.NearestFilter;
                                m.map.needsUpdate = true;
                                this.packTextures.set(folder, m.map);
                            }
                        });
                    });
                    this.loadedParts.set(url, { name: url, scene: gltf.scene });
                })
                .catch((err) => {
                    console.error(`CITY GROWTH: failed to load ${url}`, err);
                })
                .finally(() => this.loadingModels.delete(url));
            this.loadingModels.set(url, job);
            return job;
        });
        return Promise.all(jobs).then(() => undefined);
    }

    private stageUrls(stage: number): string[] {
        return CITY_STAGES[stage].models.map((m) => m.url);
    }

    /** Stream in the models for the later stages without blocking the game. */
    private preloadLaterStages(): void {
        const urls: string[] = [];
        for (let s = 1; s <= MAX_STAGE; s++) urls.push(...this.stageUrls(s));
        urls.push(...PARASOL_URLS, CITY_LIGHTPOST_URL, ...PROP_URLS);
        this.loadModels(urls).then(() =>
            console.log("CITY GROWTH: all city stage models loaded"),
        );
    }

    private cloneModel(url: string, scale: number): THREE.Object3D | null {
        const part = this.loadedParts.get(url);
        if (!part) return null;
        const model = part.scene.clone();
        if (scale !== 1) model.scale.setScalar(scale);
        if (url.includes("/buildings/building-")) {
            // Modular-buildings models rely on the shared palette texture
            model.traverse((child) => {
                if (child instanceof THREE.Mesh && child.material) {
                    this.applyPaletteTexture(child.material);
                }
            });
        }
        return model;
    }

    // ------------------------------------------------------------------
    // City growth: lots
    // ------------------------------------------------------------------

    private lots: BuildingInstance[] = [];

    /**
     * Fill a lot with a building (and garden / parasols) for the given stage.
     * stage -1 = empty lot. Returns false if the stage's models are not loaded yet.
     */
    private buildLot(instance: BuildingInstance, stage: number): boolean {
        const data = instance.userData!;
        const group = instance.group;

        if (stage < 0) {
            this.clearLot(group);
            data.tower = undefined;
            return true;
        }

        const stageDef = CITY_STAGES[stage];
        if (
            stageDef.nature &&
            (data.infill || Math.random() >= stageDef.nature.houseChance)
        ) {
            return this.buildWoods(instance, stageDef.nature);
        }

        const candidates = stageDef.models.filter(
            (m) => this.loadedParts.has(m.url) && !(data.infill && m.wide),
        );
        if (candidates.length === 0) {
            this.loadModels(this.stageUrls(stage));
            return false;
        }
        const def = candidates[Math.floor(Math.random() * candidates.length)];
        const model = this.cloneModel(def.url, def.scale);
        if (!model) return false;

        this.clearLot(group);
        group.add(model);
        data.tower = towerSpecForUrl(def.url)
            ? { url: def.url, model, floors: 0 }
            : undefined;
        if (data.tower) this.setTowerFloors(data, this.desiredTowerFloors(data), false);

        // Footprint in the lot's local frame (local +z faces the road)
        const box = new THREE.Box3().setFromObject(model);
        const halfW = (box.max.x - box.min.x) / 2;
        const halfD = (box.max.z - box.min.z) / 2;

        const distance =
            data.skyline || stageDef.farSetback
                ? data.suburbX
                : SIDEWALK_EDGE_X + stageDef.frontYard + halfD;
        instance.initialX = data.side * distance;
        if (data.skyline) return true; // just the tower, far behind the street

        if (stageDef.garden) this.addGarden(group, halfW, halfD);
        if (stageDef.parasols && Math.random() < 0.6) {
            this.addParasols(group, halfD, distance - halfD - SIDEWALK_EDGE_X);
        }
        if (stageDef.life) this.addStreetLife(group, stageDef.life, halfW, halfD, distance);
        return true;
    }

    /** Fill a lot with a patch of woods. Returns false if the trees are not loaded yet. */
    private buildWoods(instance: BuildingInstance, nature: NatureDef): boolean {
        const data = instance.userData!;
        const group = instance.group;
        const urls = FOREST_TREE_URLS.filter((u) => this.loadedParts.has(u));
        if (urls.length === 0) {
            this.loadModels(FOREST_TREE_URLS);
            return false;
        }

        this.clearLot(group);
        data.tower = undefined;
        instance.initialX = data.side * NATURE_LOT_X;

        const [min, max] = data.infill ? nature.infillTrees : nature.trees;
        const count = min + Math.floor(Math.random() * (max - min + 1));
        // Local frame: x runs along the road, +z points at the road.
        // Keep trees off the sidewalk (|world x| >= 11.5) and within the lot.
        const zMax = NATURE_LOT_X - 11.5;
        const zMin = NATURE_LOT_X - 30;
        for (let i = 0; i < count; i++) {
            const url = urls[Math.floor(Math.random() * urls.length)];
            const tree = this.cloneModel(url, rand(nature.scale[0], nature.scale[1]));
            if (!tree) continue;
            // Spread trees evenly over the depth, so the woods start at the road
            const slot = (i + Math.random()) / count;
            tree.position.set(rand(-2.3, 2.3), 0, zMax - slot * (zMax - zMin));
            tree.rotation.y = Math.random() * Math.PI * 2;
            group.add(tree);
        }
        return true;
    }

    // ------------------------------------------------------------------
    // City growth: street life in front of the buildings
    // ------------------------------------------------------------------

    private treePalette: THREE.Texture | null = null;
    private plazaMaterial: THREE.MeshStandardMaterial | null = null;

    /** Empty a lot, freeing geometry it created itself (models share theirs). */
    private clearLot(group: THREE.Object3D): void {
        group.traverse((child) => {
            if (child.userData.ownedGeometry && child instanceof THREE.Mesh) {
                child.geometry.dispose();
            }
        });
        group.clear();
    }

    private getTreePalette(): THREE.Texture {
        if (!this.treePalette) {
            const tex = this.textureLoader.load(TREE_PALETTE_TEXTURE_PATH);
            tex.flipY = false;
            tex.magFilter = THREE.NearestFilter;
            tex.minFilter = THREE.NearestFilter;
            this.treePalette = tex;
        }
        return this.treePalette;
    }

    private getPlazaMaterial(): THREE.MeshStandardMaterial {
        if (!this.plazaMaterial) {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 128;
            const ctx = canvas.getContext("2d");
            if (ctx) {
                ctx.fillStyle = "#d8d2c6";
                ctx.fillRect(0, 0, 128, 128);
                ctx.strokeStyle = "#b9b1a3";
                ctx.lineWidth = 3;
                for (let i = 0; i <= 128; i += 32) {
                    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 128); ctx.stroke();
                    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(128, i); ctx.stroke();
                }
            }
            const tex = new THREE.CanvasTexture(canvas);
            tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(2, 2);
            this.plazaMaterial = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
        }
        return this.plazaMaterial;
    }

    /** Add a prop at a lot-local position (x along the road, z toward the road). */
    private placeProp(
        group: THREE.Object3D,
        url: string,
        scale: number,
        x: number,
        z: number,
        rotY = 0,
    ): void {
        const prop = this.cloneModel(url, scale);
        if (!prop) return;
        prop.position.set(x, 0, z);
        prop.rotation.y = rotY;
        group.add(prop);
    }

    /**
     * Street furniture between the building and the road. Lot-local frame:
     * x runs along the road, +z points at the road. `distance` is the lot
     * centre's distance from the road centreline, so world |x| = distance - z.
     */
    private addStreetLife(
        group: THREE.Object3D,
        life: "town" | "main" | "plaza",
        halfW: number,
        halfD: number,
        distance: number,
    ): void {
        const front = halfD; // building facade
        const propertyEdge = distance - 10; // sidewalk's outer edge (world |x| = 10)
        const treeLine = distance - 7.3; // street trees near the curb
        const benchLine = distance - 9.2; // benches on the sidewalk, facing the road
        const rnd = (a: number, b: number) => a + Math.random() * (b - a);
        const side = () => (Math.random() < 0.5 ? -1 : 1);

        if (life === "town") {
            // Picket fence along the property line with a gap for the gate
            const extent = Math.min(halfW + 1.0, 4);
            for (let x = -extent + 0.5; x <= extent - 0.5 + 0.01; x += 1) {
                if (Math.abs(x) < 0.6) continue;
                this.placeProp(group, PROP.picket, 1, x, propertyEdge - 0.25);
            }
            // Stepping-stone path from the door to the gate
            for (let z = front + 0.5; z < propertyEdge - 0.3; z += 1) {
                this.placeProp(group, PROP.stonePath, CITY_KIT_SCALE, 0, z);
            }
            this.placeProp(group, GARDEN_PLANTER_URL, CITY_KIT_SCALE, side() * halfW * 0.6, front + 0.5);
            if (Math.random() < 0.7) {
                this.placeProp(
                    group,
                    PROP.streetTree,
                    rnd(0.5, 0.7),
                    side() * rnd(1.2, Math.max(1.3, halfW)),
                    (front + propertyEdge) / 2,
                    rnd(0, Math.PI * 2),
                );
            }
            return;
        }

        if (life === "main") {
            if (Math.random() < 0.5) {
                const x = Math.min(halfW - 0.4, 1.4);
                this.placeProp(group, PROP.hedgeBox, 0.8, -x, front + 0.35, Math.PI / 2);
                this.placeProp(group, PROP.hedgeBox, 0.8, x, front + 0.35, Math.PI / 2);
            }
            if (Math.random() < 0.55) {
                this.placeProp(group, PROP.streetTree, rnd(0.85, 1.05), rnd(-1.5, 1.5), treeLine, rnd(0, Math.PI * 2));
            }
            if (Math.random() < 0.25) {
                this.placeProp(group, PROP.bench, 1, rnd(-1.2, 1.2), benchLine);
            }
            return;
        }

        // Plaza: paving between facade and sidewalk, planters, benches, trees
        const width = Math.min(2 * halfW + 1.2, 6);
        const depth = Math.max(0.5, propertyEdge - front);
        const paving = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), this.getPlazaMaterial());
        paving.rotation.x = -Math.PI / 2;
        paving.position.set(0, rnd(0.03, 0.05), front + depth / 2);
        paving.receiveShadow = true;
        paving.userData.ownedGeometry = true;
        group.add(paving);

        const cornerX = width / 2 - 0.45;
        this.placeProp(group, PROP.hedgeBox, 0.8, -cornerX, propertyEdge - 0.45, Math.PI / 2);
        this.placeProp(group, PROP.hedgeBox, 0.8, cornerX, propertyEdge - 0.45, Math.PI / 2);
        if (Math.random() < 0.6) {
            this.placeProp(group, PROP.bench, 1, rnd(-0.6, 0.6), front + depth * 0.45);
        }
        if (Math.random() < 0.5) {
            this.placeProp(group, PROP.streetTree, rnd(0.8, 1.0), side() * (width / 2 - 0.6), front + depth * 0.5, rnd(0, Math.PI * 2));
        }
        if (Math.random() < 0.7) {
            this.placeProp(group, PROP.streetTree, rnd(0.9, 1.1), rnd(-1.5, 1.5), treeLine, rnd(0, Math.PI * 2));
        }
    }

    private addGarden(group: THREE.Object3D, halfW: number, halfD: number): void {
        const treeCount = 1 + Math.floor(Math.random() * 3);
        for (let i = 0; i < treeCount; i++) {
            const url = GARDEN_TREE_URLS[Math.floor(Math.random() * GARDEN_TREE_URLS.length)];
            const tree = this.cloneModel(url, 3.2 + Math.random() * 1.2);
            if (!tree) continue;
            const sideSign = i % 2 === 0 ? 1 : -1;
            tree.position.set(
                sideSign * (halfW + 1.0 + Math.random() * 1.2),
                0,
                -halfD + Math.random() * (halfD * 2 + 1.5),
            );
            tree.rotation.y = Math.random() * Math.PI * 2;
            group.add(tree);
        }
        const planter = this.cloneModel(GARDEN_PLANTER_URL, CITY_KIT_SCALE);
        if (planter) {
            planter.position.set(
                (Math.random() < 0.5 ? -1 : 1) * halfW * 0.5,
                0,
                halfD + 0.7,
            );
            group.add(planter);
        }
    }

    private addParasols(group: THREE.Object3D, halfD: number, gap: number): void {
        const count = 1 + Math.floor(Math.random() * 2);
        for (let i = 0; i < count; i++) {
            const url = PARASOL_URLS[i % PARASOL_URLS.length];
            const parasol = this.cloneModel(url, CITY_KIT_SCALE);
            if (!parasol) continue;
            // In front of the shop, on the sidewalk side of the building
            parasol.position.set(
                (i === 0 ? -1 : 1) * (0.8 + Math.random() * 0.6),
                0,
                halfD + Math.max(0.5, gap * 0.5) + 0.6,
            );
            group.add(parasol);
        }
    }

    private desiredLotStage(data: NonNullable<BuildingInstance["userData"]>): number {
        const jitter = data.jitter ?? 0;
        if (data.skyline) {
            // Fills in a bit more with every answer, but never completely
            const filled = 1 - Math.exp(-(this.journey - SKYLINE_START) / SKYLINE_FILL_RATE);
            return jitter < filled ? MAX_STAGE : -1;
        }
        const stage = stageForJourney(this.journey, jitter);
        if (
            data.infill &&
            !CITY_STAGES[stage].nature &&
            stage < INFILL_MIN_STAGE
        ) {
            return -1;
        }
        return stage;
    }

    /** Set how far along the journey the player is (stage number, no upper limit). */
    public setJourney(journey: number): void {
        const value = Math.max(0, journey);
        if (value === this.journey) return;
        this.journey = value;
        const stage = CITY_STAGES[stageForJourney(value, 0)].name;
        console.log(`CITY GROWTH: journey ${value.toFixed(2)} (${stage})`);
    }

    // ------------------------------------------------------------------
    // City growth: skyscrapers that keep getting taller
    // ------------------------------------------------------------------

    private towerGeometries: Map<string, THREE.BufferGeometry> = new Map();

    /** Extra floors a downtown tower should have right now (grows without end). */
    private desiredTowerFloors(data: NonNullable<BuildingInstance["userData"]>): number {
        const past = this.journey - MAX_STAGE + (data.jitter ?? 0);
        if (past <= 0) return 0;
        const bonus = data.skyline ? SKYLINE_BONUS_FLOORS : 0;
        return Math.min(
            TOWER_MAX_EXTRA_FLOORS,
            Math.floor(past * TOWER_FLOORS_PER_STAGE) + bonus,
        );
    }

    /** Swap the tower's geometry for one with `floors` extra floors. */
    private setTowerFloors(
        data: NonNullable<BuildingInstance["userData"]>,
        floors: number,
        animate: boolean,
    ): void {
        const tower = data.tower;
        const spec = tower && towerSpecForUrl(tower.url);
        if (!tower || !spec || floors === tower.floors) return;

        let oldH = 0;
        let newH = 0;
        (tower.model as THREE.Object3D).traverse((child) => {
            if (!(child instanceof THREE.Mesh)) return;
            // The untouched geometry from the loaded model (shared by all clones)
            if (!child.userData.baseGeometry) child.userData.baseGeometry = child.geometry;
            const base: THREE.BufferGeometry = child.userData.baseGeometry;
            let geo = base;
            if (floors > 0) {
                const key = `${tower.url}|${child.name}|${floors}`;
                geo = this.towerGeometries.get(key) ?? buildTallerTower(base, spec, floors);
                this.towerGeometries.set(key, geo);
            }
            if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
            if (!geo.boundingBox) geo.computeBoundingBox();
            oldH = Math.max(oldH, child.geometry.boundingBox!.max.y);
            newH = Math.max(newH, geo.boundingBox!.max.y);
            child.geometry = geo;
        });
        if (newH <= 0) return;

        if (animate) {
            // Rise smoothly from the old height to the new one
            tower.growFrom = oldH / newH;
            tower.growStart = performance.now() + Math.random() * 300;
        }
        tower.floors = floors;
    }

    /** Animate towers rising to their new height. */
    private updateTowerGrowth(data: NonNullable<BuildingInstance["userData"]>, now: number): void {
        const tower = data.tower;
        if (!tower || typeof tower.growStart !== "number") return;
        const model = tower.model as THREE.Object3D;
        const t = Math.max(0, (now - tower.growStart) / TOWER_GROW_MS);
        const k = t >= 1 ? 1 : tower.growFrom + (1 - tower.growFrom) * easeOutBack(t);
        model.scale.y = SKYSCRAPER_SCALE * k;
        if (t >= 1) tower.growStart = undefined;
    }

    /** Rebuild a lot when the city level asks for a different stage, and animate it. */
    private updateLot(instance: BuildingInstance, now: number): void {
        const data = instance.userData;
        if (!data || data.buildingType !== "lot") return;
        const group = instance.group;

        const desired = this.desiredLotStage(data);
        if (desired !== data.stage && this.buildLot(instance, desired)) {
            const growing = desired > data.stage;
            data.stage = desired;
            if (growing) {
                // Stagger a little so a row of buildings rises in a wave
                data.growStart = now + Math.random() * 400;
                group.scale.y = 0.01;
            } else {
                data.growStart = undefined;
                group.scale.y = 1;
            }
        }

        if (data.tower && data.stage === MAX_STAGE) {
            const floors = this.desiredTowerFloors(data);
            if (floors !== data.tower.floors) this.setTowerFloors(data, floors, true);
            this.updateTowerGrowth(data, now);
        }

        if (typeof data.growStart === "number") {
            const t = (now - data.growStart) / GROW_DURATION_MS;
            if (t < 0) {
                group.scale.y = 0.01;
            } else if (t >= 1) {
                group.scale.y = 1;
                data.growStart = undefined;
            } else {
                group.scale.y = Math.max(0.01, easeOutBack(t));
            }
        }
    }

    /** Whether the city has grown past this (garden / tree / lightpost) prop. */
    private updateCityProp(instance: BuildingInstance): boolean {
        const data = instance.userData;
        if (!data) return false;
        const type = data.type;

        if (type && GARDEN_INSTANCE_TYPES.has(type)) {
            // Belongs to the nearest original lot on the same side of the road
            if (data.lotRef === undefined) {
                const side = Math.sign(instance.initialX);
                let best: BuildingInstance | null = null;
                let bestDist = 7;
                for (const lot of this.lots) {
                    if (lot.userData?.infill || lot.userData?.skyline) continue;
                    if (lot.userData?.side !== side) continue;
                    const dz = Math.abs(lot.userData.baseZ - instance.initialZ);
                    if (dz < bestDist) {
                        bestDist = dz;
                        best = lot;
                    }
                }
                data.lotRef = best;
            }
            return !!data.lotRef && data.lotRef.userData?.stage !== SUBURB_STAGE;
        }

        if (type === "foliage") {
            // Roadside pines thin out from town to main street
            if (data.cityJitter === undefined) data.cityJitter = Math.random();
            return this.journey > SUBURB_STAGE + 0.6 + data.cityJitter * 2.4;
        }

        if (type === "bench") {
            // No benches in the woods; they show up with the first houses
            if (data.cityJitter === undefined) data.cityJitter = Math.random();
            return this.journey < 1.2 + data.cityJitter;
        }

        if (type === "lightpost") {
            if (data.cityJitter === undefined) data.cityJitter = Math.random();
            // A dark forest road: street lights appear in the countryside
            if (this.journey < 0.6 + data.cityJitter * 0.9) return true;
            const wantCity =
                this.journey >= MAIN_STREET_STAGE - 0.4 + data.cityJitter;
            const group = instance.group;
            if (wantCity && !data.cityLamp && this.loadedParts.has(CITY_LIGHTPOST_URL)) {
                const lamp = this.cloneModel(CITY_LIGHTPOST_URL, 1);
                if (lamp) {
                    // Use the same texture as the original lamp so both look alike
                    let oldMap: THREE.Texture | null = null;
                    group.traverse((child) => {
                        const mat = (child as THREE.Mesh).material as
                            | THREE.MeshStandardMaterial
                            | undefined;
                        if (!oldMap && mat && !Array.isArray(mat) && mat.map) oldMap = mat.map;
                    });
                    if (oldMap) {
                        lamp.traverse((child) => {
                            if (!(child instanceof THREE.Mesh)) return;
                            const mat = (child.material as THREE.MeshStandardMaterial).clone();
                            mat.map = oldMap;
                            mat.needsUpdate = true;
                            child.material = mat;
                        });
                    }
                    data.originalChildren = [...group.children];
                    group.clear();
                    group.add(lamp);
                    data.cityLamp = true;
                }
            } else if (!wantCity && data.cityLamp && data.originalChildren) {
                group.clear();
                data.originalChildren.forEach((c: THREE.Object3D) => group.add(c));
                data.cityLamp = false;
            }
        }
        return false;
    }

    private createInitialBuildings(): void {
        if (!this.scene || this.buildingsCreated || !this.assetsLoaded) return;
        console.log("SceneryManager: Creating city lots...");

        const spacing = SCENERY_LOOP_DISTANCE_BUILDINGS / LOTS_PER_SIDE;
        this.lots = [];

        for (const side of [-1, 1]) {
            for (let k = 0; k < LOTS_PER_SIDE; k++) {
                for (const infill of [false, true]) {
                    const z =
                        -3 -
                        k * spacing -
                        (side === 1 ? spacing / 4 : 0) -
                        (infill ? spacing / 2 : 0);
                    const suburbX =
                        SUBURB_X_MIN + Math.random() * (SUBURB_X_MAX - SUBURB_X_MIN);

                    const group = new THREE.Group();
                    group.position.set(side * suburbX, 0, z);
                    group.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
                    group.userData.isManagedBySceneryManager = true;
                    this.scene.add(group);

                    const instance: BuildingInstance = {
                        group,
                        initialZ: z,
                        initialX: side * suburbX,
                        userData: {
                            buildingType: "lot",
                            jitter: Math.random(),
                            stage: -2, // not built yet
                            side,
                            infill,
                            baseZ: z,
                            suburbX,
                        },
                    };
                    const stage = this.desiredLotStage(instance.userData!);
                    if (this.buildLot(instance, stage)) {
                        instance.userData!.stage = stage;
                    }
                    this.buildingInstances.push(instance);
                    this.lots.push(instance);

                    // Original garden path / gate / fences for the suburban homes
                    if (!infill) {
                        this.createRoadFromHouseToBoardwalk(side * suburbX, z, side);
                    }
                }
            }

            // Skyline: towers far behind the street that keep filling in past downtown
            const skylineSpacing = SCENERY_LOOP_DISTANCE_BUILDINGS / SKYLINE_LOTS_PER_SIDE;
            for (let k = 0; k < SKYLINE_LOTS_PER_SIDE; k++) {
                const z = -6 - k * skylineSpacing - (side === 1 ? skylineSpacing / 2 : 0);
                const skylineX = SKYLINE_X_MIN + Math.random() * (SKYLINE_X_MAX - SKYLINE_X_MIN);
                const group = new THREE.Group();
                group.position.set(side * skylineX, 0, z);
                group.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
                group.userData.isManagedBySceneryManager = true;
                this.scene.add(group);
                const instance: BuildingInstance = {
                    group,
                    initialZ: z,
                    initialX: side * skylineX,
                    userData: {
                        type: "skyline", // keeps roadside trees from being placed around it
                        buildingType: "lot",
                        skyline: true,
                        jitter: Math.random(),
                        stage: -2,
                        side,
                        baseZ: z,
                        suburbX: skylineX,
                    },
                };
                const stage = this.desiredLotStage(instance.userData!);
                if (this.buildLot(instance, stage)) instance.userData!.stage = stage;
                this.buildingInstances.push(instance);
                this.lots.push(instance);
            }
        }

        this.buildingsCreated = true;
        console.log(`SceneryManager: Created ${this.lots.length} city lots.`);
    }

    private createBenchesAlongRoad(): void {
        if (!this.scene) return;
        console.log("SceneryManager: Creating benches next to lightposts...");

        this.gltfLoader.load(getAssetUrl("buildings/bench.glb"), (gltf) => {
            const treeTexture = this.textureLoader.load(
                getAssetUrl("textures/colormaptree.png"),
                () =>
                    console.log(
                        "Bench Texture: colormaptree.png loaded successfully via shared loader.",
                    ),
                undefined,
                (err) =>
                    console.error(
                        "Bench Texture: FAILED to load colormaptree.png via shared loader!",
                        err,
                    ),
            );

            treeTexture.flipY = false;
            treeTexture.magFilter = THREE.NearestFilter;
            treeTexture.minFilter = THREE.NearestFilter;

            for (let i = 0; i < NUM_LIGHTPOSTS; i++) {
                const zPos = -i * LIGHTPOST_SPACING;

                const leftBench = gltf.scene.clone();
                leftBench.scale.set(1, 1, 1);

                const rightBench = gltf.scene.clone();
                rightBench.scale.set(2, 2, 2);

                leftBench.traverse((child) => {
                    if (child instanceof THREE.Mesh && child.material) {
                        if (
                            child.material instanceof THREE.MeshStandardMaterial
                        ) {
                            child.material = child.material.clone();
                            child.material.map = treeTexture;
                            child.material.needsUpdate = true;
                        }
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });

                rightBench.traverse((child) => {
                    if (child instanceof THREE.Mesh && child.material) {
                        if (
                            child.material instanceof THREE.MeshStandardMaterial
                        ) {
                            child.material = child.material.clone();
                            child.material.map = treeTexture;
                            child.material.needsUpdate = true;
                        }
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });

                const benchOffsetX = 3;
                leftBench.position.set(
                    -LIGHTPOST_OFFSET - benchOffsetX,
                    0,
                    zPos,
                );
                leftBench.rotation.y = Math.PI / 2;

                rightBench.position.set(
                    LIGHTPOST_OFFSET + benchOffsetX,
                    0,
                    zPos,
                );
                rightBench.rotation.y = -Math.PI / 2;

                leftBench.userData = {
                    initialZ: zPos,
                    type: "bench",
                    initialX: -LIGHTPOST_OFFSET - benchOffsetX,
                    useDirectPositionUpdate: true,
                    visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                    repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                    loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                };
                rightBench.userData = {
                    initialZ: zPos,
                    type: "bench",
                    initialX: LIGHTPOST_OFFSET + benchOffsetX,
                    useDirectPositionUpdate: true,
                    visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                    repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                    loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                };

                if (this.scene) {
                    this.scene.add(leftBench);
                    this.scene.add(rightBench);
                }

                this.buildingInstances.push({
                    group: leftBench,
                    initialZ: zPos,
                    initialX: -LIGHTPOST_OFFSET - benchOffsetX,
                    userData: {
                        type: "bench",
                        useDirectPositionUpdate: true,
                        visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                        repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                        loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                    },
                });

                this.buildingInstances.push({
                    group: rightBench,
                    initialZ: zPos,
                    initialX: LIGHTPOST_OFFSET + benchOffsetX,
                    userData: {
                        type: "bench",
                        useDirectPositionUpdate: true,
                        visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                        repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                        loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                    },
                });
            }

            console.log(
                `SceneryManager: Created ${NUM_LIGHTPOSTS * 2} benches next to lightposts.`,
            );
        });
    }

    private createBoardwalk(): void {
        if (!this.scene) return;
        console.log("SceneryManager: Creating boardwalk along the road...");

        const gridCanvas = document.createElement("canvas");
        gridCanvas.width = 256;
        gridCanvas.height = 256;
        const ctx = gridCanvas.getContext("2d");
        if (ctx) {
            ctx.fillStyle = "#808080";
            ctx.fillRect(0, 0, 256, 256);

            ctx.strokeStyle = "#000000";
            ctx.lineWidth = 2;

            for (let x = 0; x <= 256; x += 32) {
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, 256);
                ctx.stroke();
            }

            for (let y = 0; y <= 256; y += 32) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(256, y);
                ctx.stroke();
            }
        }

        const gridTexture = new THREE.CanvasTexture(gridCanvas);
        gridTexture.wrapS = THREE.RepeatWrapping;
        gridTexture.wrapT = THREE.RepeatWrapping;
        gridTexture.repeat.set(4, 1);

        const boardwalkGeometry = new THREE.PlaneGeometry(
            BOARDWALK_WIDTH,
            ROAD_SEGMENT_LENGTH,
        );

        const boardwalkMaterial = new THREE.MeshStandardMaterial({
            map: gridTexture,
            roughness: 0.9,
            metalness: 0.1,
            side: THREE.DoubleSide,
        });

        const NUM_SEGMENTS = NUM_ROAD_SEGMENTS;
        const boardwalkSegments = [];

        for (let i = 0; i < NUM_SEGMENTS; i++) {
            const placementZ =
                -ROAD_SEGMENT_LENGTH / 2 - i * ROAD_SEGMENT_LENGTH;

            const leftBoardwalkMesh = new THREE.Mesh(
                boardwalkGeometry,
                boardwalkMaterial.clone(),
            );
            leftBoardwalkMesh.rotation.x = -Math.PI / 2;
            leftBoardwalkMesh.position.set(0, 0, 0);
            leftBoardwalkMesh.receiveShadow = true;

            const leftBoardwalk = new THREE.Group();
            leftBoardwalk.position.set(-BOARDWALK_OFFSET, 0.04, placementZ);
            leftBoardwalk.add(leftBoardwalkMesh);

            const rightBoardwalkMesh = new THREE.Mesh(
                boardwalkGeometry,
                boardwalkMaterial.clone(),
            );
            rightBoardwalkMesh.rotation.x = -Math.PI / 2;
            rightBoardwalkMesh.position.set(0, 0, 0);
            rightBoardwalkMesh.receiveShadow = true;

            const rightBoardwalk = new THREE.Group();
            rightBoardwalk.position.set(BOARDWALK_OFFSET, 0.04, placementZ);
            rightBoardwalk.add(rightBoardwalkMesh);

            this.scene.add(leftBoardwalk);
            this.scene.add(rightBoardwalk);

            boardwalkSegments.push(leftBoardwalk);
            boardwalkSegments.push(rightBoardwalk);

            this.buildingInstances.push({
                group: leftBoardwalk,
                initialZ: placementZ,
                initialX: -BOARDWALK_OFFSET,
                userData: {
                    type: "boardwalk",
                    side: "left",
                    useDirectPositionUpdate: true,
                    repositionThreshold: REPOSITION_THRESHOLD_Z,
                    loopDistance: ROAD_LOOP_DISTANCE,
                },
            });

            this.buildingInstances.push({
                group: rightBoardwalk,
                initialZ: placementZ,
                initialX: BOARDWALK_OFFSET,
                userData: {
                    type: "boardwalk",
                    side: "right",
                    useDirectPositionUpdate: true,
                    repositionThreshold: REPOSITION_THRESHOLD_Z,
                    loopDistance: ROAD_LOOP_DISTANCE,
                },
            });
        }

        console.log(
            `SceneryManager: Created ${NUM_SEGMENTS * 2} boardwalk segments with exact road behavior.`,
        );
    }

    private readonly ROAD_MODEL_DEFAULT_LENGTH = 1.0;
    private readonly ROAD_MODEL_Y_OFFSET = 0.01;

    private createRoadFromHouseToBoardwalk(
        houseX: number,
        houseZ: number,
        side: number,
    ): void {
        if (!this.scene) return;

        const shouldCreateFence = Math.random() < 0.3;

        if (shouldCreateFence) {
            this.gltfLoader.load(getAssetUrl("buildings/fence-gate.glb"), (gateGltf) => {
                const boardwalkEdgeX = side * PATH_OFFSET;
                const gate = gateGltf.scene.clone();

                if (this.fenceCreator) {
                    this.fenceCreator.createConnectedPerpFence(
                        boardwalkEdgeX,
                        houseZ,
                        side,
                        {
                            xAxisOffset: 0.0,
                            zAxisOffset: 0.0,
                            segmentSpacing: PERP_FENCE_SEGMENT_SPACING,
                            segmentsPerFence: PERP_FENCE_SEGMENT_COUNT,
                            fenceScale: PERP_FENCE_SCALE,
                        },
                    );
                }

                const gateTexture = this.textureLoader.load(
                    getAssetUrl("textures/colormaptree.png"),
                    () =>
                        console.log("Fence Gate Texture: loaded successfully"),
                );
                gateTexture.flipY = false;
                gateTexture.magFilter = THREE.NearestFilter;
                gateTexture.minFilter = THREE.NearestFilter;

                gate.traverse((child) => {
                    if (child instanceof THREE.Mesh && child.material) {
                        if (
                            child.material instanceof THREE.MeshStandardMaterial
                        ) {
                            child.material = child.material.clone();
                            child.material.map = gateTexture;
                            child.material.needsUpdate = true;
                        }
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });

                gate.position.set(boardwalkEdgeX, 0, houseZ);
                gate.scale.set(1.5, 1.5, 1.5);
                gate.rotation.y = (Math.PI / 2) * -side;

                this.scene?.add(gate);
                console.log(
                    `FENCE GATE: Placed at exact boardwalk edge x=${boardwalkEdgeX.toFixed(2)}, z=${houseZ.toFixed(2)}`,
                );

                this.gltfLoader.load(getAssetUrl("buildings/fence.glb"), (fenceGltf) => {
                    const fenceTexture = this.textureLoader.load(
                        getAssetUrl("textures/colormaptree.png"),
                        () =>
                            console.log(
                                "Fence Segment Texture: loaded successfully",
                            ),
                    );
                    fenceTexture.flipY = false;
                    fenceTexture.magFilter = THREE.NearestFilter;
                    fenceTexture.minFilter = THREE.NearestFilter;

                    const FENCE_SPACING_Z = 3.2;
                    const FENCE_SEGMENT_LENGTH = 6.0;
                    const FENCE_SCALE = 1.5;

                    const FENCE_GATE_Z_GAP = 1.0;

                    const PERP_FENCE_LEFT_X_OFFSET = 1.5;
                    const PERP_FENCE_RIGHT_X_OFFSET = 1.5;
                    const PERP_FENCE_Z_OFFSET = 3.2;

                    const pathLength = Math.abs(houseX - boardwalkEdgeX);
                    const numSegmentsNeeded =
                        Math.ceil(pathLength / FENCE_SEGMENT_LENGTH) + 1;

                    const applyFenceTexture = (segment: THREE.Group) => {
                        segment.traverse((child) => {
                            if (child instanceof THREE.Mesh && child.material) {
                                if (
                                    child.material instanceof
                                    THREE.MeshStandardMaterial
                                ) {
                                    child.material = child.material.clone();
                                    child.material.map = fenceTexture;
                                    child.material.needsUpdate = true;
                                }
                                child.castShadow = true;
                                child.receiveShadow = true;
                            }
                        });
                    };

                    const storeFenceSegment = (
                        segment: THREE.Group,
                        posX: number,
                        posZ: number,
                        fenceType: string = "fence",
                    ) => {
                        this.scene?.add(segment);

                        this.buildingInstances.push({
                            group: segment,
                            initialZ: posZ,
                            initialX: posX,
                            userData: {
                                type: fenceType,
                                useDirectPositionUpdate: false,
                                visibilityDistance:
                                    STANDARD_VISIBILITY_DISTANCE,
                                loopDistance: SCENERY_LOOP_DISTANCE_BUILDINGS,
                            },
                        });
                    };

                    for (
                        let zOffset = -FENCE_GATE_Z_GAP * 2;
                        zOffset <= FENCE_GATE_Z_GAP * 2;
                        zOffset += FENCE_GATE_Z_GAP
                    ) {
                        if (Math.abs(zOffset) < 0.1) continue;

                        const fenceSegment = fenceGltf.scene.clone();
                        applyFenceTexture(fenceSegment);

                        fenceSegment.position.set(
                            boardwalkEdgeX,
                            0,
                            houseZ + zOffset,
                        );
                        fenceSegment.scale.set(
                            FENCE_SCALE,
                            FENCE_SCALE,
                            FENCE_SCALE,
                        );
                        fenceSegment.rotation.y = (Math.PI / 2) * -side;

                        storeFenceSegment(
                            fenceSegment,
                            boardwalkEdgeX,
                            houseZ + zOffset,
                            "fence-z",
                        );

                        console.log(
                            `FENCE Z-SEGMENT: Placed at gate x=${boardwalkEdgeX.toFixed(2)}, z=${(houseZ + zOffset).toFixed(2)}`,
                        );
                    }

                    for (
                        let offsetIndex = -1;
                        offsetIndex <= 1;
                        offsetIndex++
                    ) {
                        const offsetZ = offsetIndex * FENCE_SPACING_Z;

                        for (
                            let segmentIndex = 1;
                            segmentIndex < numSegmentsNeeded;
                            segmentIndex++
                        ) {
                            const segmentOffsetX =
                                segmentIndex *
                                FENCE_SEGMENT_LENGTH *
                                (side === -1 ? 1 : -1);
                            const fenceX = boardwalkEdgeX + segmentOffsetX;

                            if (
                                (side === -1 && fenceX > houseX) ||
                                (side === 1 && fenceX < houseX)
                            ) {
                                continue;
                            }

                            const fenceSegment = fenceGltf.scene.clone();
                            applyFenceTexture(fenceSegment);

                            fenceSegment.position.set(
                                fenceX,
                                0,
                                houseZ + offsetZ,
                            );
                            fenceSegment.scale.set(
                                FENCE_SCALE,
                                FENCE_SCALE,
                                FENCE_SCALE,
                            );
                            fenceSegment.rotation.y = (Math.PI / 2) * -side;

                            storeFenceSegment(
                                fenceSegment,
                                fenceX,
                                houseZ + offsetZ,
                            );

                            console.log(
                                `FENCE X-SEGMENT: Placed row=${offsetIndex}, segment=${segmentIndex} at x=${fenceX.toFixed(2)}, z=${(houseZ + offsetZ).toFixed(2)}`,
                            );
                        }
                    }
                });

                this.buildingInstances.push({
                    group: gate,
                    initialZ: houseZ,
                    initialX: boardwalkEdgeX,
                    userData: {
                        type: "fence",
                        useDirectPositionUpdate: false,
                        visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                        loopDistance: SCENERY_LOOP_DISTANCE_BUILDINGS,
                    },
                });
            });
        }

        if (!this.scene) return;
        console.log(
            `SceneryManager: Creating simple path from house at (${houseX.toFixed(1)}, ${houseZ.toFixed(1)}) to boardwalk...`,
        );

        const gateX = side * PATH_OFFSET; // Gate position becomes our reference point

        console.log(
            `PATH DEBUG: side=${side}, gateX=${gateX.toFixed(2)}, houseX=${houseX.toFixed(2)}`,
        );

        const pathLength = Math.abs(houseX - gateX);
        const pathCenterX = (houseX + gateX) / 2;
        const PATH_WIDTH = 0.5;

        const pathGeometry = new THREE.PlaneGeometry(pathLength, PATH_WIDTH);

        const pathCanvas = document.createElement("canvas");
        pathCanvas.width = 256;
        pathCanvas.height = 256;
        const ctx = pathCanvas.getContext("2d");

        if (ctx) {
            ctx.fillStyle = "#8B4513";
            ctx.fillRect(0, 0, 256, 256);

            ctx.strokeStyle = "#5D2906";
            ctx.lineWidth = 2;

            for (let x = 0; x <= 256; x += 32) {
                ctx.beginPath();
                ctx.moveTo(x, 0);
                ctx.lineTo(x, 256);
                ctx.stroke();
            }

            for (let y = 0; y <= 256; y += 32) {
                ctx.beginPath();
                ctx.moveTo(0, y);
                ctx.lineTo(256, y);
                ctx.stroke();
            }
        }

        const pathTexture = new THREE.CanvasTexture(pathCanvas);
        pathTexture.wrapS = THREE.RepeatWrapping;
        pathTexture.wrapT = THREE.RepeatWrapping;
        pathTexture.repeat.set(4, 1);

        const pathMaterial = new THREE.MeshStandardMaterial({
            map: pathTexture,
            roughness: 0.9,
            metalness: 0.1,
            side: THREE.DoubleSide,
        });

        const pathMesh = new THREE.Mesh(pathGeometry, pathMaterial);
        pathMesh.rotation.x = -Math.PI / 2;

        const pathGroup = new THREE.Group();
        pathGroup.position.set(pathCenterX, 0.03, houseZ);

        pathGroup.add(pathMesh);

        if (this.scene) {
            this.scene.add(pathGroup);
        }

        const pathUserData = {
            type: "houseRoad",
            initialZ: houseZ,
            initialX: pathCenterX,
            useDirectPositionUpdate: false,
            visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
            loopDistance: SCENERY_LOOP_DISTANCE_BUILDINGS,
        };

        pathGroup.userData = pathUserData;

        this.buildingInstances.push({
            group: pathGroup,
            initialZ: houseZ,
            initialX: pathCenterX,
            userData: pathUserData,
        });

        console.log(
            `Created simple brown path connecting house to boardwalk at z=${houseZ.toFixed(1)}, Length=${pathLength.toFixed(1)}`,
        );
    }

    private createLightposts(): void {
        if (!this.scene) return;
        console.log(
            "SceneryManager: Creating lightposts along the boardwalk...",
        );

        this.gltfLoader.load(getAssetUrl("buildings/lightpost-single.glb"), (gltf) => {
            const treeTexture = this.textureLoader.load(
                getAssetUrl("textures/colormaptree.png"),
                () =>
                    console.log(
                        "Lightpost Texture: colormaptree.png loaded successfully via shared loader.",
                    ),
                undefined,
                (err) =>
                    console.error(
                        "Lightpost Texture: FAILED to load colormaptree.png via shared loader!",
                        err,
                    ),
            );

            treeTexture.flipY = false;
            treeTexture.magFilter = THREE.NearestFilter;
            treeTexture.minFilter = THREE.NearestFilter;

            for (let i = 0; i < NUM_LIGHTPOSTS; i++) {
                const zOffset = i * LIGHTPOST_SPACING + (Math.random() * 2 - 1);

                const leftLightpost = gltf.scene.clone();
                leftLightpost.scale.set(2, 2, 2);

                const rightLightpost = gltf.scene.clone();
                rightLightpost.scale.set(2, 2, 2);

                leftLightpost.traverse((child) => {
                    if (child instanceof THREE.Mesh && child.material) {
                        if (
                            child.material instanceof THREE.MeshStandardMaterial
                        ) {
                            child.material = child.material.clone();
                            child.material.map = treeTexture;
                            child.material.needsUpdate = true;
                        }
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });

                rightLightpost.traverse((child) => {
                    if (child instanceof THREE.Mesh && child.material) {
                        if (
                            child.material instanceof THREE.MeshStandardMaterial
                        ) {
                            child.material = child.material.clone();
                            child.material.map = treeTexture;
                            child.material.needsUpdate = true;
                        }
                        child.castShadow = true;
                        child.receiveShadow = true;
                    }
                });

                const zPos = -i * LIGHTPOST_SPACING;
                leftLightpost.position.set(-LIGHTPOST_OFFSET, 0, zPos);
                leftLightpost.rotation.y = Math.PI / 2;

                rightLightpost.position.set(LIGHTPOST_OFFSET, 0, zPos);
                rightLightpost.rotation.y = -Math.PI / 2;

                leftLightpost.userData = {
                    initialZ: zPos,
                    type: "lightpost",
                    initialX: -LIGHTPOST_OFFSET,
                    useDirectPositionUpdate: true,
                    visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                    repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                    loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                };
                rightLightpost.userData = {
                    initialZ: zPos,
                    type: "lightpost",
                    initialX: LIGHTPOST_OFFSET,
                    useDirectPositionUpdate: true,
                    visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                    repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                    loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                };

                if (this.scene) {
                    this.scene.add(leftLightpost);
                    this.scene.add(rightLightpost);
                }

                this.buildingInstances.push({
                    group: leftLightpost,
                    initialZ: zPos,
                    initialX: -LIGHTPOST_OFFSET,
                    userData: {
                        type: "lightpost",
                        useDirectPositionUpdate: true,
                        visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                        repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                        loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                    },
                });

                this.buildingInstances.push({
                    group: rightLightpost,
                    initialZ: zPos,
                    initialX: LIGHTPOST_OFFSET,
                    userData: {
                        type: "lightpost",
                        useDirectPositionUpdate: true,
                        visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                        repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                        loopDistance: LIGHTPOST_SPACING * NUM_LIGHTPOSTS,
                    },
                });
            }

            console.log(
                `SceneryManager: Created ${NUM_LIGHTPOSTS * 2} lightposts with direct position updates.`,
            );
        });
    }

    private createFoliageAroundBuildings(): void {
        if (!this.scene) return;
        console.log("SceneryManager: Creating foliage around buildings...");

        const treeTexture = this.textureLoader.load(
            getAssetUrl("textures/colormaptree.png"),
        );
        treeTexture.flipY = false;
        treeTexture.magFilter = THREE.NearestFilter;
        treeTexture.minFilter = THREE.NearestFilter;

        const treeModels = [
            getAssetUrl("buildings/pine.glb"),
            getAssetUrl("buildings/pine-crooked.glb"),
        ];

        const loadTrees = () => {
            const applyTreeTexture = (object: THREE.Object3D) => {
                object.traverse((child) => {
                    if (child instanceof THREE.Mesh && child.material) {
                        if (Array.isArray(child.material)) {
                            child.material.forEach((mat) => {
                                if (!mat.map) {
                                    mat.map = treeTexture;
                                    mat.needsUpdate = true;
                                }
                            });
                        } else if (!child.material.map) {
                            child.material.map = treeTexture;
                            child.material.needsUpdate = true;
                        }
                    }
                });
            };
            for (let i = 0; i < NUM_TREES; i++) {
                const randomTreeModel =
                    treeModels[Math.floor(Math.random() * treeModels.length)];

                this.gltfLoader.load(randomTreeModel, (gltf) => {
                    const tree = gltf.scene;
                    applyTreeTexture(tree);

                    tree.traverse((child) => {
                        if (child instanceof THREE.Mesh) {
                            child.castShadow = true;
                            child.receiveShadow = true;
                        }
                    });

                    if (this.buildingInstances.length > 0) {
                        const buildingOnly = this.buildingInstances.filter(
                            (instance) =>
                                !instance.userData?.type ||
                                instance.userData?.type === "building",
                        );

                        if (buildingOnly.length === 0) return;

                        const randomBuildingIndex = Math.floor(
                            Math.random() * buildingOnly.length,
                        );
                        const randomBuilding =
                            buildingOnly[randomBuildingIndex];

                        const isLeftSide = randomBuilding.initialX < 0;
                        let treeX;

                        const buildingWidth = 5;
                        const safeDistance = 3;

                        if (isLeftSide) {
                            const buildingEdge =
                                randomBuilding.initialX + buildingWidth / 2;
                            const boardwalkEdge = -(
                                BOARDWALK_OFFSET -
                                BOARDWALK_WIDTH / 2
                            );

                            const availableSpace =
                                Math.abs(
                                    buildingEdge + safeDistance - boardwalkEdge,
                                ) - 2;

                            if (availableSpace <= 0) {
                                return;
                            }

                            treeX =
                                buildingEdge +
                                safeDistance +
                                Math.random() * availableSpace * 0.7;

                            if (treeX > boardwalkEdge) {
                                return;
                            }
                        } else {
                            const buildingEdge =
                                randomBuilding.initialX - buildingWidth / 2;
                            const boardwalkEdge =
                                BOARDWALK_OFFSET - BOARDWALK_WIDTH / 2;

                            const availableSpace =
                                Math.abs(
                                    buildingEdge - safeDistance - boardwalkEdge,
                                ) - 2;

                            if (availableSpace <= 0) {
                                return;
                            }

                            treeX =
                                buildingEdge -
                                safeDistance -
                                Math.random() * availableSpace * 0.7;

                            if (treeX < boardwalkEdge) {
                                return;
                            }
                        }

                        const safeZDistance = 3;
                        const offsetZ =
                            (Math.random() * 2 + safeZDistance) *
                            (Math.random() < 0.5 ? -1 : 1);
                        const treeZ = randomBuilding.initialZ + offsetZ;

                        const scale = 0.6 + Math.random() * 0.8;
                        tree.scale.set(scale, scale, scale);

                        tree.rotation.y = Math.random() * Math.PI * 2;

                        tree.position.set(treeX, 0, treeZ);

                        tree.userData = {
                            initialZ: treeZ,
                            type: "foliage",
                            initialX: treeX,
                            useDirectPositionUpdate: true,
                            visibilityDistance: STANDARD_VISIBILITY_DISTANCE,
                            repositionThreshold: SCENERY_REPOSITION_THRESHOLD_Z,
                            loopDistance: SCENERY_LOOP_DISTANCE_BUILDINGS,
                        };

                        if (this.scene) {
                            this.scene.add(tree);
                        }

                        this.buildingInstances.push({
                            group: tree,
                            initialZ: treeZ,
                            initialX: treeX,
                            userData: {
                                type: "foliage",
                                useDirectPositionUpdate: true,
                                visibilityDistance:
                                    STANDARD_VISIBILITY_DISTANCE,
                                repositionThreshold:
                                    SCENERY_REPOSITION_THRESHOLD_Z,
                                loopDistance: SCENERY_LOOP_DISTANCE_BUILDINGS,
                            },
                        });
                    }
                });
            }

            console.log(
                `SceneryManager: Created ${NUM_TREES} trees around buildings.`,
            );
        };

        loadTrees();
    }

    public update(progress: number, currentSpeed?: number): void {
        if (!this.buildingsCreated || !this.totalDistanceScrolledRef?.current)
            return;

        this.progressPercentage = progress;

        const now = performance.now();
        const scroll = this.totalDistanceScrolledRef.current;
        this.buildingInstances.forEach((instance) => {
            this.updateLot(instance, now);
            const cityHidden = this.updateCityProp(instance);

            if (instance.userData?.useDirectPositionUpdate) {
                instance.group.position.z += currentSpeed || FORWARD_SPEED;

                // Use custom threshold if available, otherwise use default
                const threshold =
                    instance.userData?.repositionThreshold ||
                    REPOSITION_THRESHOLD_Z;

                if (instance.group.position.z > threshold) {
                    // Determine how far back to reposition based on the type of object
                    let repositionDistance = ROAD_LOOP_DISTANCE;

                    // For objects that should be based on their count and spacing
                    if (instance.userData?.type === "foliage") {
                        const treeSpacing = 10.0;
                        repositionDistance = NUM_TREES * treeSpacing;
                    } else if (instance.userData?.type === "lightpost") {
                        repositionDistance = NUM_LIGHTPOSTS * LIGHTPOST_SPACING;
                    } else if (instance.userData?.type === "bench") {
                        repositionDistance = NUM_LIGHTPOSTS * LIGHTPOST_SPACING;
                    }

                    instance.group.position.z -= repositionDistance;
                }

                const distanceFromCamera = Math.abs(instance.group.position.z);
                const visibilityDistance =
                    instance.userData?.visibilityDistance || 600;

                if (distanceFromCamera > visibilityDistance || cityHidden) {
                    if (instance.group.visible) {
                        instance.group.visible = false;
                    }
                } else {
                    if (!instance.group.visible) {
                        instance.group.visible = true;
                    }
                }
            } else {
                const loopDistance =
                    instance.userData?.loopDistance ||
                    SCENERY_LOOP_DISTANCE_BUILDINGS;

                const worldZ = instance.initialZ + scroll;
                const loopZ =
                    ((worldZ % loopDistance) + loopDistance) % loopDistance;
                const finalZ = loopZ - loopDistance;

                if (
                    instance.userData?.type === "fence" &&
                    typeof instance.userData?.relativeOffsetZ === "number"
                ) {
                    instance.group.position.z =
                        finalZ + instance.userData.relativeOffsetZ;
                    instance.group.position.x = instance.initialX;
                } else {
                    instance.group.position.z = finalZ;
                    instance.group.position.x = instance.initialX;
                }

                const distanceFromCamera = Math.abs(finalZ);
                const visibilityDistance =
                    instance.userData?.visibilityDistance ||
                    STANDARD_VISIBILITY_DISTANCE;

                if (distanceFromCamera > visibilityDistance || cityHidden) {
                    if (instance.group.visible) {
                        instance.group.visible = false;
                    }
                } else {
                    if (!instance.group.visible) {
                        instance.group.visible = true;
                    }
                }
            }
        });
    }

    public dispose(): void {
        if (this.disposalTimeoutId) {
            clearTimeout(this.disposalTimeoutId);
            this.disposalTimeoutId = null;
        }
        const scene = this.scene;
        const instancesToDispose = [...this.buildingInstances];

        const UNIFIED_DISPOSE_TIMEOUT = 30000;

        this.disposalTimeoutId = setTimeout(() => {
            if (scene) {
                const sceneryTypes = instancesToDispose.reduce(
                    (acc, instance) => {
                        const type = instance.userData?.type || "building";
                        acc[type] = (acc[type] || 0) + 1;
                        return acc;
                    },
                    {} as Record<string, number>,
                );

                instancesToDispose.forEach((instance) => {
                    const isInScene = scene.children.includes(instance.group);
                    if (isInScene) {
                        scene.remove(instance.group);
                    }

                    instance.group.traverse((child) => {
                        if (child instanceof THREE.Mesh) {
                            if (child.geometry) {
                                child.geometry.dispose();
                            }

                            if (Array.isArray(child.material)) {
                                child.material.forEach((material) => {
                                    if (material.map) material.map.dispose();
                                    material.dispose();
                                });
                            } else if (child.material) {
                                if (child.material.map)
                                    child.material.map.dispose();
                                child.material.dispose();
                            }
                        }
                    });
                });

                console.log(
                    "SceneryManager: Disposed scenery counts:",
                    Object.entries(sceneryTypes)
                        .map(([type, count]) => `${type}: ${count}`)
                        .join(", "),
                );
            } else {
                console.log(
                    "SceneryManager: Scene was null during delayed disposal.",
                );
            }
            this.disposalTimeoutId = null;
        }, UNIFIED_DISPOSE_TIMEOUT);

        this.loadedParts.clear();
        this.buildingPaletteTexture?.dispose();
        this.buildingPaletteTexture = null;
        this.assetsLoaded = false;
        this.buildingsCreated = false;
        this.groundFloorPartNames = [];
        this.middleFloorPartNames = [];
        this.middleFloorBalconyNames = [];
        this.roof1x1PartNames = [];
        this.sampleBuildingPartNames = [];
        console.log(
            "SceneryManager: Non-building resources disposed, removal scheduled.",
        );
    }
}
