export class LatestSceneCoordinator<Scene> {
  private latestScene: Scene;
  private observedSceneProp: Scene;

  constructor(initialScene: Scene) {
    this.latestScene = initialScene;
    this.observedSceneProp = initialScene;
  }

  observeSceneProp(scene: Scene): Scene {
    if (!Object.is(this.observedSceneProp, scene)) {
      this.observedSceneProp = scene;
      this.latestScene = scene;
    }
    return this.latestScene;
  }

  publish(scene: Scene): Scene {
    this.latestScene = scene;
    return scene;
  }

  current(): Scene {
    return this.latestScene;
  }
}
