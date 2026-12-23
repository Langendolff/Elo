package net.osmand.aidlapi.navdrawer;

import android.os.Bundle;
import android.os.Parcel;


import net.osmand.aidlapi.AidlParams;

public class NavDrawerFooterParams extends AidlParams {

	
	private String packageName;
	
	private String intent;
	
	private String appName;

	
	public String getPackageName() {
		return packageName;
	}

	
	public String getIntent() {
		return intent;
	}

	
	public String getAppName() {
		return appName;
	}

	public NavDrawerFooterParams(String packageName, String intent,
	                             String appName) {
		this.packageName = packageName;
		this.intent = intent;
		this.appName = appName;
	}

	protected NavDrawerFooterParams(Parcel in) {
		readFromParcel(in);
	}

	public static final Creator<NavDrawerFooterParams> CREATOR = new Creator<NavDrawerFooterParams>() {
		@Override
		public NavDrawerFooterParams createFromParcel(Parcel in) {
			return new NavDrawerFooterParams(in);
		}

		@Override
		public NavDrawerFooterParams[] newArray(int size) {
			return new NavDrawerFooterParams[size];
		}
	};

	@Override
	protected void readFromBundle(Bundle bundle) {
		packageName = bundle.getString("packageName", "");
		intent = bundle.getString("intent");
		appName = bundle.getString("appName");
	}

	@Override
	public void writeToBundle(Bundle bundle) {
		bundle.putString("packageName", packageName);
		bundle.putString("intent", intent);
		bundle.putString("appName", appName);
	}
}