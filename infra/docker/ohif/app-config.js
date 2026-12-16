window.config = {
  routerBasename: "/ohif/",
  showStudyList: true,
  extensions: [
    "@ohif/extension-default",
    "@ohif/extension-cornerstone",
    "@ohif/extension-dicom-video",
    "@ohif/extension-dicom-pdf",
  ],
  modes: ["@ohif/mode-basic"],
  customizationService: {
    global: [
      '@ohif/extension-default.customizationModule.theme',
      '@ohif/extension-default.customizationModule.vismedAIChat',
    ],
    mode: {
      '*': {
        rightPanels: {
          $unshift: ['@ohif/extension-default.panelModule.vismedAIChat'],
        },
      },
    },
  },
  showWarningMessageForCrossOrigin: true,
  showCPUFallbackMessage: true,
  showLoadingIndicator: true,
  showCine: true,
  strictZSpacingForVolumeViewport: true,
  maxNumberOfWebWorkers: 3,
  showErrorPage: true,
  defaultDataSourceName: "orthanc",
  dataSources: [
    {
      namespace: "@ohif/extension-default.dataSourcesModule.dicomweb",
      sourceName: "orthanc",
      friendlyName: "VisMed Orthanc DICOMweb",
      configuration: {
        name: "DCM4CHEE",
        wadoUriRoot: "/dicom-web",
        qidoRoot: "/dicom-web",
        wadoRoot: "/dicom-web",
        qidoSupportsIncludeField: true,
        supportsReject: true,
        imageRendering: "wadors",
        thumbnailRendering: "wadors",
        enableStudyLazyLoad: true,
        supportsFuzzyMatching: true,
        supportsWildcard: true,
        dicomUploadEnabled: true,
        singlepart: "bulkdata,pdf,video",
        omitQuotationForMultipartRequest: true,
        bulkDataURI: {
          enabled: true,
          relativeResolution: "studies",
          transform: (uri) =>
            uri
              .replace(/^https?:\/\/[^/]+/, "")
              .replace(/^\/dicom-web\/studies\/[^/]+\//, ""),
        },
      },
    },
  ],
  whiteLabeling: {
    createLogoComponentFn: function (React) {
      return React.createElement(
        "div",
        { className: "flex items-center gap-2" },
        [
          React.createElement("img", {
            key: "logo",
            src: "/ohif/logo-app/vismed-logo.png",
            className: "h-8",
          }),
          React.createElement(
            "span",
            { key: "text", className: "text-white text-lg font-bold" },
            "VISMED"
          ),
        ]
      );
    },
  },
};
